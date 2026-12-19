//! Several sequences in one session, advanced together by one pass.
//!
//! Each sequence owns its recurrent states, convolution rings, K/V caches
//! and position (`DecodeWorkspace::with_sequences`); the weights, the scratch
//! and the speculative pass's planes are shared. `select` binds every layer
//! to one sequence, so every single-sequence path (the plain step, the
//! blocked prefill, the speculative pass and its rollback) acts on that
//! sequence unchanged. `step_sequences` advances several sequences by one
//! token each in one pass: one column per sequence through every projection,
//! and the convolution, delta step, rotary preparation, K/V write and
//! attention of each layer once per sequence on its own state
//! (`speculate::Scratch::encode_lanes`). Each sequence's token, logits and
//! state are those of a plain step of that sequence alone, bit for bit
//! (checked on the real model below).
use std::{io, time::{Duration, Instant}};

use super::{buffer_bytes, NativeModel, Pending};
use crate::{
    native_encoder::MetalEncoder,
    qwen35::VOCABULARY,
    speculate::{width_for, Lane, MAX_WIDTH},
};

impl NativeModel {
    /// Load the model with `sequences` sequences of `capacity` positions
    /// each, every one reset, sequence 0 selected.
    pub fn load_sequences<R: io::Read + io::Seek>(reader: R, file_len: u64, capacity: usize, sequences: usize)
        -> io::Result<Self>
    {
        let mut model = Self::open(reader, file_len, capacity, sequences)?;
        for s in 1..sequences { model.reset_sequence(s)?; }
        Ok(model)
    }

    /// Sequences the session holds.
    pub fn sequences(&self) -> usize { self.bindings.workspace.sequences() }

    /// The sequence `greedy`, `speculate`, `reset` and `position` act on.
    pub fn selected(&self) -> usize { self.bindings.workspace.selected() }

    /// Make `s` the sequence every single-sequence method acts on.
    pub fn select(&mut self, s: usize) -> io::Result<()> {
        let old = self.selected();
        if s == old { return Ok(()); }
        self.bindings.select(s)?;
        self.parked[old] = self.position;
        self.position = self.parked[s];
        Ok(())
    }

    /// Positions sequence `s` has consumed.
    pub fn position_of(&self, s: usize) -> Option<usize> {
        if s == self.selected() { Some(self.position) } else { self.parked.get(s).copied() }
    }

    fn set_position_of(&mut self, s: usize, position: usize) {
        if s == self.selected() { self.position = position } else { self.parked[s] = position }
    }

    /// Start sequence `s` afresh; no other sequence changes.
    pub fn reset_sequence(&mut self, s: usize) -> io::Result<()> {
        let ranges: Vec<_> = self.bindings.workspace.reset_ranges_of(s)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "No such sequence"))?.collect();
        self.poisoned = true;
        for range in ranges {
            buffer_bytes(&mut self.buffers, range.start, range.byte_len)?.fill(0);
        }
        self.set_position_of(s, 0);
        self.poisoned = false;
        Ok(())
    }

    /// Advance each named sequence by one token in one pass: `(sequence,
    /// token)` per lane, each sequence at most once. Returns each lane's
    /// greedy next token, which is what a plain step of that sequence alone
    /// returns. Needs `enable_speculation` (the pass's scratch, and the
    /// attention reader every plain step must share with the pass).
    pub fn step_sequences(&mut self, lanes: &[(usize, u32)]) -> io::Result<Vec<u32>> {
        let ids: Vec<(usize, [u32; 1])> = lanes.iter().map(|&(s, id)| (s, [id])).collect();
        let lanes: Vec<(usize, &[u32])> = ids.iter().map(|(s, id)| (*s, &id[..])).collect();
        self.run_lanes(&lanes)
    }

    /// One pass over lanes of any length: each sequence consumes its IDs at
    /// its next positions and keeps them all. Returns the greedy token after
    /// each column, lanes in order.
    pub(crate) fn run_lanes(&mut self, lanes: &[(usize, &[u32])]) -> io::Result<Vec<u32>> {
        if self.poisoned {
            return Err(io::Error::other("Reset the session after a failed Metal submission"));
        }
        if lanes.iter().flat_map(|l| l.1).any(|&id| u64::from(id) >= VOCABULARY) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Token outside the supported vocabulary"));
        }
        let n: usize = lanes.iter().map(|l| l.1.len()).sum();
        let width = width_for(n)
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Pass wider than the widest instance"))?;
        let mut passes = Vec::with_capacity(lanes.len());
        for &(sequence, ids) in lanes {
            let start = self.position_of(sequence)
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "No such sequence"))?;
            if start + ids.len() > self.capacity() {
                return Err(io::Error::new(io::ErrorKind::InvalidInput, "Decode context capacity exceeded"));
            }
            passes.push(Lane { sequence, start, ids });
        }
        let spec = self.speculation.as_ref().ok_or_else(|| io::Error::other("Speculation is not enabled"))?;
        let command = Pending::begin(&self.queue)?;
        {
            let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &self.handles)? };
            spec.scratch.encode_lanes(&mut encoder, &self.bindings, self.dispatch.attention(), &passes, width, false)?;
        }
        self.poisoned = true;
        command.finish()?;
        let tokens = (0..n).map(|i| {
            let bytes = self.speculation_bytes(self.speculation.as_ref().unwrap().scratch.token(i), 4)?;
            let id = u32::from_le_bytes(bytes.try_into().unwrap());
            if u64::from(id) >= VOCABULARY { return Err(io::Error::other("Metal pass had no valid greedy token")); }
            Ok(id)
        }).collect::<io::Result<Vec<_>>>()?;
        for lane in &passes { self.set_position_of(lane.sequence, lane.start + lane.ids.len()); }
        self.poisoned = false;
        Ok(tokens)
    }
}

/// One sequence of a joint run.
#[derive(Clone, Debug)]
pub struct Generated {
    /// The prompt's next token first, then every generated token.
    pub output: Vec<u32>,
    /// From the start of the run to this sequence's first token: the prompts
    /// before it included.
    pub first_token: Duration,
    /// From this sequence's first token to its last.
    pub decode: Duration,
    /// From the first joint step to this sequence's last token.
    pub joint: Duration,
}

/// What a joint run did.
#[derive(Clone, Debug, Default)]
pub struct Joint {
    pub sequences: Vec<Generated>,
    /// From the first joint step to the last token of any sequence.
    pub joint: Duration,
    /// Steps by the number of sequences they advanced; index 1 counts plain steps.
    pub steps_by_live: [usize; MAX_WIDTH + 1],
}

/// Greedy generation for several prompts at once, one per sequence of the
/// session (sequence i gets `prompts[i]`). Each prompt goes through the
/// same `greedy` call it would get alone, one after the other. Then every
/// live sequence advances one token per pass until it has `max[i]` tokens
/// or emits `eos`; a single live sequence takes plain steps. Each
/// sequence's output equals its own plain greedy generation alone.
pub fn generate(model: &mut NativeModel, prompts: &[&[u32]], max: &[usize], eos: u32) -> io::Result<Joint> {
    let count = prompts.len();
    if count == 0 || count > model.sequences() || max.len() != count || max.contains(&0) || count > MAX_WIDTH {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "One prompt and one token limit per sequence"));
    }
    let started = Instant::now();
    let mut outputs = Vec::with_capacity(count);
    let mut firsts = Vec::with_capacity(count);
    for (s, prompt) in prompts.iter().enumerate() {
        model.select(s)?;
        model.reset()?;
        let mut output = Vec::with_capacity(max[s]);
        output.push(model.greedy(prompt)?);
        outputs.push(output);
        firsts.push((started.elapsed(), Instant::now()));
    }
    let joint_started = Instant::now();
    let done = |s: usize, outputs: &[Vec<u32>]| outputs[s].len() >= max[s] || outputs[s].last() == Some(&eos);
    let mut last = vec![None; count];
    let mut steps_by_live = [0; MAX_WIDTH + 1];
    for s in 0..count { if done(s, &outputs) { last[s] = Some(Instant::now()); } }
    loop {
        let live: Vec<usize> = (0..count).filter(|&s| last[s].is_none()).collect();
        let tokens = match live.as_slice() {
            [] => break,
            &[s] => {
                model.select(s)?;
                vec![model.greedy(&[*outputs[s].last().unwrap()])?]
            }
            _ => {
                let lanes: Vec<(usize, u32)> = live.iter().map(|&s| (s, *outputs[s].last().unwrap())).collect();
                model.step_sequences(&lanes)?
            }
        };
        steps_by_live[live.len()] += 1;
        let now = Instant::now();
        for (&s, token) in live.iter().zip(tokens) {
            outputs[s].push(token);
            if done(s, &outputs) { last[s] = Some(now); }
        }
    }
    let end = last.iter().flatten().max().copied().unwrap_or(joint_started);
    let sequences = outputs.into_iter().zip(firsts).zip(last).map(|((output, (first_token, first_at)), last)| {
        let last = last.unwrap_or(first_at);
        Generated { output, first_token, decode: last.saturating_duration_since(first_at),
            joint: last.saturating_duration_since(joint_started) }
    }).collect();
    Ok(Joint { sequences, joint: end.saturating_duration_since(joint_started), steps_by_live })
}

#[cfg(test)]
#[path = "sequences_check.rs"]
mod sequences_check;
