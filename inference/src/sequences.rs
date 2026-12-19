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
//! (`speculate::Scratch::encode_lanes`). Each sequence's token, retained logits and
//! state are those of a plain step of that sequence alone, bit for bit
//! (checked on the real model below).
use std::{io, time::{Duration, Instant}};

use super::{buffer_bytes, NativeModel, Pending};
use crate::{
    first_projection::CACHE_BYTES,
    metal::Slice,
    native_encoder::MetalEncoder,
    qwen35::VOCABULARY,
    speculate::{width_for, Lane, Pass, MAX_WIDTH},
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
        self.run_lanes(&lanes, Pass::Tokens)
    }

    /// One pass over lanes of any length: each sequence consumes its IDs at
    /// its next positions and keeps them all. Returns the greedy token after
    /// each column, lanes in order.
    pub(crate) fn run_lanes(&mut self, lanes: &[(usize, &[u32])], purpose: Pass) -> io::Result<Vec<u32>> {
        let (starts, tokens) = self.pass_lanes(lanes, purpose)?;
        for (&(sequence, ids), start) in lanes.iter().zip(starts) { self.set_position_of(sequence, start + ids.len()); }
        Ok(tokens)
    }

    /// One speculative pass over several sequences: each lane is a
    /// sequence's anchor (its last emitted token) followed by its proposals.
    /// Each lane keeps the longest prefix its sequence agrees with; a lane
    /// rejected in part is rolled back from its own snapshot, leaving every
    /// other sequence as the pass left it. Each sequence's position advances
    /// by its `keep`. The state left in each sequence is the one plain steps
    /// over its kept IDs leave.
    pub fn speculate_sequences(&mut self, lanes: &[(usize, &[u32])]) -> io::Result<Vec<crate::agreement::Accepted>> {
        let (starts, tokens) = self.pass_lanes(lanes, Pass::Archive)?;
        let mut verdicts = Vec::with_capacity(lanes.len());
        let mut replays = Vec::new();
        let mut column = 0;
        for (&(sequence, ids), &start) in lanes.iter().zip(&starts) {
            let verdict = crate::agreement::agreement(ids, &tokens[column..column + ids.len()])?;
            if verdict.keep < ids.len() { replays.push((sequence, column, start, verdict.keep)); }
            verdicts.push(verdict);
            column += ids.len();
        }
        if !replays.is_empty() {
            let spec = self.speculation.as_ref().ok_or_else(|| io::Error::other("Speculation is not enabled"))?;
            let command = Pending::begin(&self.queue)?;
            {
                let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &self.handles)? };
                for &(sequence, column, start, keep) in &replays {
                    spec.scratch.encode_replay_lane(&mut encoder, &self.bindings, sequence, column, start, keep)?;
                }
            }
            self.poisoned = true;
            command.finish()?;
            self.poisoned = false;
        }
        for ((&(sequence, _), start), verdict) in lanes.iter().zip(starts).zip(&verdicts) {
            self.set_position_of(sequence, start + verdict.keep);
        }
        Ok(verdicts)
    }

    /// Encode and run one pass over `lanes` at each sequence's position
    /// without moving it; with `Pass::Archive`, first snapshot every sequence whose
    /// lane carries proposals and archive the recurrent inputs for a
    /// rollback. Returns each lane's start and the token after each column.
    fn pass_lanes(&mut self, lanes: &[(usize, &[u32])], purpose: Pass) -> io::Result<(Vec<usize>, Vec<u32>)> {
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
        let verify = purpose == Pass::Archive;
        let cached = match lanes {
            [(_, [a]), (_, [b])] if !verify => self.blocked_prefill.as_ref().and_then(|p| {
                let storage = Slice { buffer: p.slot, byte_offset: 0 };
                p.first_projection.as_ref().filter(|_| p.plan.bytes() >= CACHE_BYTES)
                    .map(|cache| cache.plan(storage, [*a, *b]))
            }),
            _ => None,
        };
        let spec = self.speculation.as_ref().ok_or_else(|| io::Error::other("Speculation is not enabled"))?;
        let command = Pending::begin(&self.queue)?;
        {
            let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &self.handles)? };
            let proposals = verify && passes.iter().any(|l| l.ids.len() > 1);
            for lane in passes.iter().filter(|l| proposals && l.ids.len() > 1) {
                spec.scratch.encode_snapshot_of(&mut encoder, &self.bindings, lane.sequence)?;
            }
            let output = if verify && !proposals { Pass::Full } else { purpose };
            spec.scratch.encode_lanes(&mut encoder, &self.bindings, self.dispatch.attention(), &passes, width, output, cached)?;
        }
        self.poisoned = true;
        let completed = command.finish();
        if let Some(pass) = cached {
            let cache = self.blocked_prefill.as_mut().and_then(|p| p.first_projection.as_deref_mut()).unwrap();
            if completed.is_ok() { cache.complete(pass); }
            else { *cache = Default::default(); }
        }
        completed?;
        // With sampling, each column's token is drawn with its sequence's
        // seed and position from the column's exact top candidates.
        #[cfg(feature = "sampling")]
        if self.sampling().is_some() {
            let tokens = self.sampled_lane_tokens(&passes)?;
            self.poisoned = false;
            return Ok((passes.iter().map(|l| l.start).collect(), tokens));
        }
        let tokens = (0..n).map(|i| {
            let bytes = self.speculation_bytes(self.speculation.as_ref().unwrap().scratch.token(i), 4)?;
            let id = u32::from_le_bytes(bytes.try_into().unwrap());
            if u64::from(id) >= VOCABULARY { return Err(io::Error::other("Metal pass had no valid greedy token")); }
            Ok(id)
        }).collect::<io::Result<Vec<_>>>()?;
        self.poisoned = false;
        Ok((passes.iter().map(|l| l.start).collect(), tokens))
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
    let done = |s: usize, outputs: &[Vec<u32>]| outputs[s].len() >= max[s] || outputs[s].last().is_some_and(|&t| crate::qwen35::ends_generation(t, eos));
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

/// The longest draft the head makes.
#[cfg(feature = "mtp")]
const DRAFT_MAX: usize = crate::mtp::MAX_DRAFT;
#[cfg(not(feature = "mtp"))]
const DRAFT_MAX: usize = 0;

/// The MTP head a joint speculative run drafts with, when the build has it.
#[cfg(feature = "mtp")]
pub type Head = super::mtp::MtpHead;
/// Without the `mtp` feature there is no head to draft with.
#[cfg(not(feature = "mtp"))]
pub enum Head {}

/// What a joint speculative run did.
#[derive(Clone, Debug, Default)]
pub struct SpeculativeJoint {
    pub joint: Joint,
    /// Per sequence, (passes, proposals carried, proposals accepted) by source.
    pub lookup: Vec<(usize, usize, usize)>,
    pub head: Vec<(usize, usize, usize)>,
    /// Per sequence, its passes by the rows its lane had (index 1: the anchor alone).
    pub rows: Vec<[usize; MAX_WIDTH + 1]>,
    /// Tokens the head drafted per sequence, used or not.
    pub drafted: Vec<usize>,
    /// Per sequence at the end, its draft vocabulary's rows and the windows
    /// that drafted over the full vocabulary (`DraftVocab::Context`).
    pub vocab: Vec<(usize, usize)>,
    /// Time to build every sequence's draft vocabulary from its prompt.
    pub vocab_build: Duration,
}

/// Speculative greedy generation for several prompts at once, one per
/// sequence: each prompt through the call it would get alone (with the
/// head, `prefill_with_head`), one after the other; then each pass carries
/// one lane per live sequence, its anchor followed by that sequence's
/// proposals, from its own suffix lookup or, with `head`, its own drafts,
/// chosen as the one-sequence loop chooses them. How many proposals each
/// lane carries is `plan_lanes`, from each sequence's context and
/// acceptance estimate. Acceptance and rollback are per sequence. A single
/// live sequence with nothing to carry takes a plain step. Each sequence's
/// output equals its own plain greedy generation alone.
pub fn generate_speculative(model: &mut NativeModel, prompts: &[&[u32]], max: &[usize], eos: u32,
    mut head: Option<&mut Head>) -> io::Result<SpeculativeJoint>
{
    let count = prompts.len();
    if count == 0 || count > model.sequences() || max.len() != count || max.contains(&0) || count > MAX_WIDTH {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "One prompt and one token limit per sequence"));
    }
    let started = Instant::now();
    let mut outputs: Vec<u32> = Vec::with_capacity(count);
    let mut firsts = Vec::with_capacity(count);
    for (s, prompt) in prompts.iter().enumerate() {
        model.select(s)?;
        model.reset()?;
        let first = match head.as_deref_mut() {
            #[cfg(feature = "mtp")]
            Some(h) => { h.select(s)?; super::mtp::prefill_with_head(model, h, prompt)? }
            #[cfg(not(feature = "mtp"))]
            Some(h) => match *h {},
            None => model.greedy(prompt)?,
        };
        outputs.push(first);
        firsts.push((started.elapsed(), Instant::now()));
    }
    speculate_from(model, prompts, &outputs, &firsts, max, eos, head)
}

/// [`generate_speculative`] after the prompts: each sequence `s` has
/// consumed `prompts[s]` (and, with `head`, the head is ready to draft after
/// it), its first token is `firsts[s]`, which was known at `at[s]` (the time
/// from the start of the run, and the instant).
pub fn speculate_from(model: &mut NativeModel, prompts: &[&[u32]], firsts: &[u32], at: &[(Duration, Instant)],
    max: &[usize], eos: u32, mut head: Option<&mut Head>) -> io::Result<SpeculativeJoint>
{
    use crate::{
        propose::{Proposer, SuffixConfig, SuffixLookup},
        speculate::{carry, draft_length, pass_rate, plan_lanes, Acceptance, LaneDraft},
    };
    let count = prompts.len();
    if count == 0 || count > model.sequences() || max.len() != count || firsts.len() != count || at.len() != count
        || max.contains(&0) || count > MAX_WIDTH {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "One prompt and one token limit per sequence"));
    }
    let mut outputs: Vec<Vec<u32>> = firsts.iter().map(|&first| vec![first]).collect();
    let firsts = at.to_vec();
    let joint_started = Instant::now();
    let mut result = SpeculativeJoint {
        lookup: vec![(0, 0, 0); count], head: vec![(0, 0, 0); count],
        rows: vec![[0; MAX_WIDTH + 1]; count], drafted: vec![0; count], ..Default::default()
    };
    let mut lookups: Vec<SuffixLookup> = prompts.iter().zip(&outputs).map(|(prompt, out)| {
        let mut lookup = SuffixLookup::new(SuffixConfig::default());
        lookup.reserve(model.capacity());
        lookup.observe(prompt);
        lookup.observe(out);
        lookup
    }).collect();
    let built = Instant::now();
    if let Some(h) = head.as_deref_mut() {
        for s in 0..count { head_vocab(model, h, s, prompts[s], None, true)?; head_vocab(model, h, s, &outputs[s], None, false)?; }
    }
    result.vocab_build = built.elapsed();
    #[cfg(feature = "mtp")]
    let per_draft = head.as_deref_mut().map_or(0.0, |h| { let _ = h.select(0); h.draft_cost() });
    #[cfg(not(feature = "mtp"))]
    let per_draft = 0.0;
    let has_head = head.is_some();
    let (mut from_lookup, mut from_head) = (vec![Acceptance::new(); count], vec![Acceptance::new(); count]);
    let mut guesses: Vec<Vec<u32>> = vec![Vec::with_capacity(64); count];
    let mut drafts: Vec<Vec<u32>> = vec![Vec::new(); count];
    let mut use_lookup = vec![true; count];
    // Which proposer sequence `s`'s next lane uses and how many tokens the
    // head drafts for it, as the one-sequence loop decides.
    let choose = |guesses: &[u32], lookup_p: f64, head_p: f64, room: usize, context: usize| -> (bool, usize) {
        if !has_head { return (true, 0); }
        let k = draft_length(DRAFT_MAX.min(MAX_WIDTH - 1), head_p, per_draft, context).min(room);
        let carried = carry(guesses.len(), lookup_p);
        if carried > 0 && pass_rate(carried, lookup_p, 0.0) >= pass_rate(k, head_p, per_draft) { (true, 0) } else { (false, k) }
    };
    let done = |s: usize, outputs: &[Vec<u32>]| outputs[s].len() >= max[s] || outputs[s].last().is_some_and(|&t| crate::qwen35::ends_generation(t, eos));
    let mut last = vec![None; count];
    for s in 0..count { if done(s, &outputs) { last[s] = Some(Instant::now()); } }
    // The head's first drafts, from each prompt's last hidden state.
    let mut ks = vec![0; count];
    for s in 0..count {
        if last[s].is_some() { continue; }
        lookups[s].propose(MAX_WIDTH - 1, &mut guesses[s]);
        let room = model.capacity().saturating_sub(model.position_of(s).unwrap() + 1).min(max[s] - outputs[s].len());
        (use_lookup[s], ks[s]) = choose(&guesses[s], from_lookup[s].0, from_head[s].0, room, model.position_of(s).unwrap());
    }
    if let Some(h) = head.as_deref_mut() {
        let tails: Vec<(usize, usize, usize, &[u32], u32, usize)> = (0..count).filter(|&s| last[s].is_none() && ks[s] > 0)
            .map(|s| (s, model.position_of(s).unwrap(), 0, &[][..], *outputs[s].last().unwrap(), ks[s])).collect();
        for (s, d) in head_tails(model, h, &tails)? { result.drafted[s] += d.len(); drafts[s] = d; }
    }
    let mut passes: Vec<Vec<u32>> = vec![Vec::with_capacity(MAX_WIDTH); count];
    loop {
        let live: Vec<usize> = (0..count).filter(|&s| last[s].is_none()).collect();
        if live.is_empty() { break; }
        let lanes: Vec<LaneDraft> = live.iter().map(|&s| {
            let position = model.position_of(s).unwrap();
            let proposals = if use_lookup[s] { &guesses[s] } else { &drafts[s] };
            let estimate = if use_lookup[s] { from_lookup[s].0 } else { from_head[s].0 };
            LaneDraft { context: position, available: proposals.len().min(model.capacity().saturating_sub(position + 1)),
                p: estimate, per_proposal: 0.0 }
        }).collect();
        let plan = plan_lanes(&lanes);
        let mut starts = Vec::with_capacity(live.len());
        for (&s, &carried) in live.iter().zip(&plan) {
            let (proposals, estimate) = if use_lookup[s] { (&guesses[s], &mut from_lookup[s]) } else { (&drafts[s], &mut from_head[s]) };
            if carried == 0 && !proposals.is_empty() { estimate.idle(); }
            passes[s].clear();
            passes[s].push(*outputs[s].last().unwrap());
            passes[s].extend_from_slice(&proposals[..carried]);
            starts.push(model.position_of(s).unwrap());
        }
        let plain = live.len() == 1 && plan[0] == 0;
        let verdicts = if plain {
            model.select(live[0])?;
            let next = model.greedy(&passes[live[0]])?;
            vec![crate::agreement::Accepted { keep: 1, next }]
        } else {
            let lanes: Vec<(usize, &[u32])> = live.iter().map(|&s| (s, &passes[s][..])).collect();
            model.speculate_sequences(&lanes)?
        };
        let now = Instant::now();
        for ((&s, &carried), verdict) in live.iter().zip(&plan).zip(&verdicts) {
            let keep = verdict.keep;
            result.rows[s][carried + 1] += 1;
            if carried > 0 {
                let (estimate, source) = if use_lookup[s] { (&mut from_lookup[s], &mut result.lookup[s]) }
                    else { (&mut from_head[s], &mut result.head[s]) };
                estimate.judge(carried, keep - 1);
                source.0 += 1;
                source.1 += carried;
                source.2 += keep - 1;
                if use_lookup[s] { lookups[s].feedback(carried, keep - 1); }
            }
            let mut emitted = passes[s][1..keep].to_vec();
            emitted.push(verdict.next);
            if let Some(h) = head.as_deref_mut() {
                let judged = (carried > 0 && !use_lookup[s]).then_some((carried, keep, verdict.next));
                head_vocab(model, h, s, &emitted, judged, false)?;
            }
            if !use_lookup[s] && !guesses[s].is_empty() {
                let seen = guesses[s].len().min(emitted.len());
                let hits = guesses[s].iter().zip(&emitted).take_while(|(g, e)| g == e).count();
                from_lookup[s].judge(seen, hits);
            }
            lookups[s].observe(&emitted);
            for token in emitted {
                if done(s, &outputs) { break; }
                outputs[s].push(token);
            }
            if done(s, &outputs) { last[s] = Some(now); }
        }
        result.joint.steps_by_live[live.len()] += 1;
        // Next proposals, and the head's catch-up and drafts.
        let mut tails = Vec::new();
        for ((&s, verdict), &start) in live.iter().zip(&verdicts).zip(&starts) {
            guesses[s].clear();
            let k = if last[s].is_some() { 0 } else {
                lookups[s].propose(MAX_WIDTH - 1, &mut guesses[s]);
                let room = model.capacity().saturating_sub(model.position_of(s).unwrap() + 1).min(max[s] - outputs[s].len());
                let (lookup_next, k) = choose(&guesses[s], from_lookup[s].0, from_head[s].0, room, model.position_of(s).unwrap());
                use_lookup[s] = lookup_next;
                k
            };
            // A finished sequence needs no catch-up; old drafts are spent.
            drafts[s].clear();
            if last[s].is_none() { tails.push((s, start, verdict.keep, verdict.next, k)); }
        }
        if let (Some(h), false) = (head.as_deref_mut(), tails.is_empty()) {
            if plain {
                let (s, start, _, next, k) = tails[0];
                #[cfg(feature = "mtp")]
                {
                    h.select(s)?;
                    drafts[s] = h.plain_tail(model, start, passes[s][0], next, k)?;
                    result.drafted[s] += drafts[s].len();
                }
                #[cfg(not(feature = "mtp"))]
                { let _ = (s, start, next, k); match *h {} }
            } else {
                // Each lane's first column in the pass, in the order of `live`.
                let column = |s: usize| live.iter().take_while(|&&t| t != s).map(|&t| passes[t].len()).sum::<usize>();
                let lanes: Vec<_> = tails.iter().map(|&(s, start, keep, next, k)|
                    (s, start, column(s), &passes[s][..keep], next, k)).collect();
                for (s, d) in head_tails(model, h, &lanes)? { result.drafted[s] += d.len(); drafts[s] = d; }
            }
        }
    }
    let end = last.iter().flatten().max().copied().unwrap_or(joint_started);
    result.joint.sequences = outputs.into_iter().zip(firsts).zip(last).map(|((output, (first_token, first_at)), last)| {
        let last = last.unwrap_or(first_at);
        Generated { output, first_token, decode: last.saturating_duration_since(first_at),
            joint: last.saturating_duration_since(joint_started) }
    }).collect();
    result.joint.joint = end.saturating_duration_since(joint_started);
    #[cfg(feature = "mtp")]
    if let Some(h) = head.as_deref_mut() {
        for s in 0..count { h.select(s)?; result.vocab.push(h.vocab_state()); }
    }
    Ok(result)
}

/// The draft vocabulary of sequence `s`: with `judged` (carried, keep,
/// next) the verdict on its head's drafts first, then the IDs it consumed
/// or emitted; with `start`, a new vocabulary from `ids`.
#[cfg(feature = "mtp")]
fn head_vocab(model: &mut NativeModel, head: &mut Head, s: usize, ids: &[u32], judged: Option<(usize, usize, u32)>,
    start: bool) -> io::Result<()>
{
    head.select(s)?;
    if let Some((carried, keep, next)) = judged { head.judge_vocab(carried, keep, next); }
    if start { head.start_vocab(model, ids) } else { head.observe_vocab(model, ids) }
}

#[cfg(not(feature = "mtp"))]
fn head_vocab(_: &mut NativeModel, head: &mut Head, _: usize, _: &[u32], _: Option<(usize, usize, u32)>, _: bool)
    -> io::Result<()>
{
    match *head {}
}

/// The head's tails of a joint pass in one command buffer, per sequence
/// `(sequence, start, first column, kept IDs, anchor, draft length)`: each
/// sequence's catch-up of its kept IDs from its lane's final rows, and its
/// draft. Returns the drafts of the sequences that drafted.
#[cfg(feature = "mtp")]
fn head_tails(model: &mut NativeModel, head: &mut Head, tails: &[(usize, usize, usize, &[u32], u32, usize)])
    -> io::Result<Vec<(usize, Vec<u32>)>>
{
    if tails.is_empty() { return Ok(Vec::new()); }
    let handles = head.table(model);
    let base = model.handles.len();
    let command = Pending::begin(&model.queue)?;
    {
        let mut e = unsafe { MetalEncoder::new(command.encoder.0, &model.pipelines, &handles)? };
        let spec = &model.speculation.as_ref().ok_or_else(|| io::Error::other("Speculation is not enabled"))?.scratch;
        let shared = match tails {
            [a, b] if crate::attention_inputs::KV_FP16_ENABLED && a.5 > 0 && b.5 > 0 => {
                Some([*a, *b].map(|(sequence, start, _, kept, anchor, length)| super::mtp::DraftLane {
                    sequence, position: start + kept.len(), anchor, length,
                }))
            }
            _ => None,
        };
        for &(s, start, column, kept, anchor, k) in tails {
            head.select(s)?;
            let draft = if shared.is_some() { 0 } else { k };
            head.encode_lane_tail(&mut e, &model.bindings, base, spec, start, column, kept, anchor, draft)?;
        }
        if let Some(lanes) = shared {
            head.encode_paired_drafts(&mut e, &model.bindings, base, spec, lanes)?;
        }
    }
    model.poisoned = true;
    command.finish()?;
    model.poisoned = false;
    let mut drafts = Vec::new();
    for &(s, _, _, _, _, k) in tails {
        if k == 0 { continue; }
        head.select(s)?;
        drafts.push((s, head.read_drafts(k)?.swap_remove(0)));
    }
    Ok(drafts)
}

#[cfg(not(feature = "mtp"))]
fn head_tails(_: &mut NativeModel, head: &mut Head, _: &[(usize, usize, usize, &[u32], u32, usize)])
    -> io::Result<Vec<(usize, Vec<u32>)>>
{
    match *head {}
}

#[cfg(test)]
#[path = "sequences_check.rs"]
mod sequences_check;

#[cfg(test)]
#[path = "sequences_speculate_check.rs"]
mod sequences_speculate_check;
