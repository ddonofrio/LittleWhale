//! The exact speculative pass: one pass over the weights computes the model's
//! greedy token at each of up to eight known positions, and a partial
//! acceptance rolls the recurrent state back to the kept prefix.
//!
//! The pass runs the blocked prefill's layer loop with the exact
//! multi-position projections of `spec_q8` and the prefill's per-position
//! kernels, then the output norm, the vocabulary for every position and one
//! selection per position. Its arithmetic per position is the single-position
//! step's, so the state it leaves equals what plain steps over the same IDs
//! leave, bit for bit (checked on the real model in `speculate_check.rs`).
//!
//! Rollback: before the pass every recurrent layer's state and convolution
//! history is copied to a snapshot, and during it each recurrent layer's raw
//! QKV, alpha and beta are archived before the convolution changes them. To
//! keep `k` of the `n` positions, the snapshot is copied back and the
//! convolution, delta inputs and delta step replay the first `k` archived
//! positions: the same kernels on the same inputs. K/V slots past the kept
//! prefix need nothing: a later step overwrites a slot before any causal read.
use std::io;

use crate::{
    attention_dispatch::{self, AttentionDispatch},
    attention_inputs::{KV_FP16_ENABLED, ROTARY_PAIRS},
    decode_workspace::Persistent,
    embedding,
    metal::{Encoder, Kernel, Slice, SpecLayout, SpecWidth},
    model_bindings::{Bindings, BoundMixer},
    output,
    qwen35::{FFN, KV_WIDTH, LAYERS, RECURRENT_QKV, RECURRENT_RANK, VOCABULARY, WIDTH},
    residual_rms,
    spec_q8::Projection,
};

const HIDDEN: usize = WIDTH as usize;
const INTERMEDIATE: usize = FFN as usize;
const KEY_VALUE: usize = KV_WIDTH as usize;
const QKV: usize = RECURRENT_QKV as usize;
const RANK: usize = RECURRENT_RANK as usize;
const VOCAB: usize = VOCABULARY as usize;
/// The widest pass; narrower passes use the first columns of each plane.
pub const MAX_WIDTH: usize = 8;
/// Pass widths the engine runs, narrowest first.
pub const WIDTHS: [SpecWidth; 3] = [SpecWidth::Two, SpecWidth::Four, SpecWidth::Eight];
const RECURRENT_LAYERS: usize = LAYERS / 4 * 3;
const STATE_BYTES: usize = RANK * 128 * 128 * 4;
const HISTORY_BYTES: usize = 3 * QKV * 4;
const HIGH_BYTES: usize = VOCAB * (HIDDEN / 32) * 18;
const EPSILON: f32 = 1e-6;

/// Cost of a pass of each width, in plain steps: the pass plus a rollback
/// (about 0.95 ms), measured in place on the M5 Pro with the chunked reader at
/// 13 to 4,252 tokens of context (see the log entry
/// 2026-12-18-lwie-speculative-step.md). Width 1 is the plain step. The one
/// place the pass size policy reads.
pub const PASS_COST: [(usize, f64); 4] = [(1, 1.0), (2, 1.09), (4, 1.13), (8, 1.60)];

/// Expected tokens a pass emits when it carries `carried` proposals, each
/// accepted with probability `p` once the ones before it were: the model's
/// token plus the run of accepted proposals.
fn expected_tokens(carried: usize, p: f64) -> f64 {
    (0..=carried).map(|i| p.powi(i as i32)).sum()
}

/// How many of `available` proposals to carry: those of the pass with the
/// most expected tokens per unit of cost under acceptance estimate `p`, and
/// none (a plain step) unless that beats a plain step. A pass whose extra
/// cost its proposals are not expected to repay is never chosen.
pub fn carry(available: usize, p: f64) -> usize {
    let mut best = (0, 1.0 / PASS_COST[0].1);
    for &(width, cost) in &PASS_COST[1..] {
        let carried = available.min(width - 1);
        if carried == 0 { continue; }
        let rate = expected_tokens(carried, p) / cost;
        if rate > best.1 { best = (carried, rate); }
    }
    best.0
}

/// How many tokens the MTP head should draft, and the loop carry, when each
/// drafted token costs `per_draft` plain steps to make: the count with the
/// most expected tokens per unit of cost (the pass and its drafts) under
/// acceptance estimate `p`, and none unless that beats a plain step. Unlike
/// `carry`, every count up to `available` is weighed, because every drafted
/// token is paid for whether a wider pass would hold more or not.
pub fn carry_drafted(available: usize, p: f64, per_draft: f64) -> usize {
    let mut best = (0, 1.0 / PASS_COST[0].1);
    for carried in 1..=available.min(MAX_WIDTH - 1) {
        let Some(&(_, pass)) = PASS_COST.iter().find(|&&(w, _)| w > carried) else { break };
        let rate = expected_tokens(carried, p) / (pass + carried as f64 * per_draft);
        if rate > best.1 { best = (carried, rate); }
    }
    best.0
}

/// Expected tokens per plain step's worth of cost of a pass carrying
/// `carried` proposals under estimate `p`, each proposal also costing
/// `per_proposal` plain steps to make; a plain step (none carried) rates 1.
pub fn pass_rate(carried: usize, p: f64, per_proposal: f64) -> f64 {
    if carried == 0 { return 1.0 / PASS_COST[0].1; }
    let cost = PASS_COST.iter().find(|&&(w, _)| w > carried).map_or(f64::INFINITY, |&(_, c)| c);
    expected_tokens(carried, p) / (cost + carried as f64 * per_proposal)
}

/// Running estimate of the chance that a proposal is accepted once those
/// before it were. Each judged proposal moves it by `WEIGHT`; a round that
/// had proposals but carried none drifts it back towards `PRIOR`, so a
/// proposer that went quiet is tried again after a few rounds.
#[derive(Clone, Copy, Debug)]
pub struct Acceptance(pub f64);

impl Acceptance {
    const PRIOR: f64 = 0.5;
    const WEIGHT: f64 = 0.15;
    const DRIFT: f64 = 0.05;

    pub fn new() -> Self { Self(Self::PRIOR) }

    /// After a pass that carried `carried` proposals and kept `accepted`.
    pub fn judge(&mut self, carried: usize, accepted: usize) {
        for i in 0..carried.min(accepted + 1) {
            let hit = if i < accepted { 1.0 } else { 0.0 };
            self.0 += Self::WEIGHT * (hit - self.0);
        }
    }

    /// After a round whose proposals were not carried.
    pub fn idle(&mut self) { self.0 += Self::DRIFT * (Self::PRIOR - self.0); }
}

impl Default for Acceptance {
    fn default() -> Self { Self::new() }
}

/// What a speculative generation did, by pass.
#[derive(Clone, Debug, Default)]
pub struct Stats {
    /// Passes by width; index 1 counts plain steps.
    pub passes: [usize; MAX_WIDTH + 1],
    pub proposed: usize,
    pub accepted: usize,
}

impl Stats {
    pub fn total(&self) -> usize { self.passes.iter().sum() }
}

/// Continue greedy generation from `first`, the model's token after the
/// consumed prompt, until `max` tokens (`first` included) or `eos`. The
/// proposer has observed the prompt and `first`. Each round asks it for
/// guesses, carries as many as `carry` allows under the running acceptance
/// estimate, runs the pass and feeds back what was kept. Returns exactly what
/// plain greedy steps return.
pub fn generate(model: &mut crate::native_model::NativeModel, proposer: &mut dyn crate::propose::Proposer,
    first: u32, max: usize, eos: u32) -> io::Result<(Vec<u32>, Stats)>
{
    let mut generated = Vec::with_capacity(max + MAX_WIDTH);
    let mut stats = Stats::default();
    let mut acceptance = Acceptance::new();
    let (mut guesses, mut pass) = (Vec::with_capacity(64), Vec::with_capacity(MAX_WIDTH));
    let mut id = first;
    generated.push(id);
    while generated.len() < max && id != eos {
        proposer.propose(MAX_WIDTH - 1, &mut guesses);
        // Never carry proposals past the context the session holds.
        let room = model.capacity().saturating_sub(model.position() + 1);
        let carried = carry(guesses.len(), acceptance.0).min(room);
        if carried == 0 && !guesses.is_empty() { acceptance.idle(); }
        pass.clear();
        pass.push(id);
        pass.extend_from_slice(&guesses[..carried]);
        let verdict = model.speculate(&pass)?;
        stats.passes[if carried == 0 { 1 } else { width_for(pass.len()).map_or(1, |w| w.positions()) }] += 1;
        stats.proposed += carried;
        stats.accepted += verdict.keep - 1;
        proposer.feedback(carried, verdict.keep - 1);
        acceptance.judge(carried, verdict.keep - 1);
        let mut emitted = pass[1..verdict.keep].to_vec();
        emitted.push(verdict.next);
        proposer.observe(&emitted);
        for token in emitted {
            if generated.len() == max || id == eos { break; }
            generated.push(token);
            id = token;
        }
    }
    Ok((generated, stats))
}

/// The narrowest pass that holds `n` positions.
pub fn width_for(n: usize) -> Option<SpecWidth> {
    WIDTHS.into_iter().find(|w| w.positions() >= n)
}

#[derive(Clone, Copy)]
struct Plane {
    slice: Slice,
    /// Floats from one position's column to the next.
    stride: usize,
}

impl Plane {
    fn at(self, position: usize) -> Slice {
        Slice { byte_offset: self.slice.byte_offset + position * self.stride * 4, ..self.slice }
    }
}

fn at(slice: Slice, bytes: usize) -> Slice { Slice { byte_offset: slice.byte_offset + bytes, ..slice } }

/// One sequence's share of a pass: `ids` at that sequence's positions
/// `start..start + ids.len()`, in consecutive columns. Every stateless
/// operation runs once over all lanes' columns; the convolution, the delta
/// step, the rotary preparation, the K/V write and attention run once per
/// lane on that sequence's own state and cache.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Lane<'a> {
    pub sequence: usize,
    pub start: usize,
    pub ids: &'a [u32],
}

/// One lane's recurrent layer: its first column, its ring and state.
#[derive(Clone, Copy)]
struct RecurrentLane { column: usize, start: usize, n: usize, history: Slice, state: Slice }

/// Scratch of the pass in one buffer: per-position planes, logits, the
/// snapshot and the archive.
pub(crate) struct Scratch {
    hidden: Plane,
    norm: Plane,
    // qkv, alpha and beta are adjacent: one copy archives all three.
    qkv: Plane,
    alpha: Plane,
    beta: Plane,
    z: Plane,
    gates: Plane,
    mixed: Plane,
    projected: Plane,
    activated: Plane,
    key: Plane,
    value: Plane,
    logits: Plane,
    tiles: Plane,
    tokens: Slice,
    archive: Slice,
    archive_bytes: usize,
    /// One snapshot of every recurrent state and ring per sequence.
    snapshot: Slice,
    pub(crate) len: usize,
}

impl Scratch {
    /// Scratch for a workspace of `sequences` sequences: the planes are
    /// shared, the snapshot is kept once per sequence.
    pub(crate) fn new(buffer: usize, sequences: usize) -> Self {
        let mut len = 0;
        let mut place = |bytes: usize| {
            let slice = Slice { buffer, byte_offset: len };
            len += bytes.div_ceil(256) * 256;
            slice
        };
        let mut plane = |width: usize| {
            let stride = width.div_ceil(64) * 64;
            Plane { slice: place(stride * 4 * MAX_WIDTH), stride }
        };
        let qkv = plane(QKV);
        let alpha = plane(RANK);
        let beta = plane(RANK);
        let hidden = plane(HIDDEN);
        let norm = plane(HIDDEN);
        let z = plane(HIDDEN);
        let gates = plane(2 * RANK);
        let mixed = plane(HIDDEN);
        let projected = plane(HIDDEN);
        let activated = plane(INTERMEDIATE);
        let key = plane(KEY_VALUE);
        let value = plane(KEY_VALUE);
        let logits = plane(VOCAB);
        let tiles = plane(output::TILES * 2);
        let tokens = place(MAX_WIDTH * 4);
        let archive_bytes = hidden.slice.byte_offset - qkv.slice.byte_offset;
        let archive = place(archive_bytes * RECURRENT_LAYERS);
        let snapshot = place((STATE_BYTES + HISTORY_BYTES) * RECURRENT_LAYERS * sequences.max(1));
        Self { hidden, norm, qkv, alpha, beta, z, gates, mixed, projected, activated, key, value, logits, tiles,
            tokens, archive, archive_bytes, snapshot, len }
    }

    /// Position `i`'s final normalized hidden state (after `output_norm`),
    /// the row the vocabulary read; valid until the next pass.
    pub(crate) fn final_row(&self, i: usize) -> Slice { self.norm.at(i) }

    /// Bytes from one position's final row to the next.
    pub(crate) fn final_stride(&self) -> usize { self.norm.stride * 4 }

    /// Byte range of position `i`'s selected token.
    pub(crate) fn token(&self, i: usize) -> Slice { at(self.tokens, i * 4) }
    /// Byte range of position `i`'s full logits.
    #[cfg_attr(not(test), allow(dead_code))]
    pub(crate) fn logits(&self, i: usize) -> Slice { self.logits.at(i) }

    /// Sequence `sequence`'s snapshot of recurrent layer `r`.
    fn snapshot_of(&self, sequence: usize, r: usize) -> (Slice, Slice) {
        let base = at(self.snapshot, (sequence * RECURRENT_LAYERS + r) * (STATE_BYTES + HISTORY_BYTES));
        (base, at(base, STATE_BYTES))
    }

    fn archive_of(&self, r: usize) -> Slice { at(self.archive, r * self.archive_bytes) }

    /// Copy every recurrent layer's state and history of the selected
    /// sequence to that sequence's snapshot.
    pub(crate) fn encode_snapshot(&self, e: &mut impl Encoder, b: &Bindings) -> io::Result<()> {
        for (r, (state, history)) in recurrent(b).enumerate() {
            let (s, h) = self.snapshot_of(b.workspace.selected(), r);
            copy(e, state, s, STATE_BYTES)?;
            copy(e, history, h, HISTORY_BYTES)?;
        }
        e.buffer_barrier()
    }

    /// Restore the snapshot and replay the first `keep` positions of the last
    /// pass, which started at `start`, through each recurrent layer's chain.
    pub(crate) fn encode_replay(&self, e: &mut impl Encoder, b: &Bindings, start: usize, keep: usize)
        -> io::Result<()>
    {
        let mut r = 0;
        for layer in b.layers() {
            let BoundMixer::Recurrent { weights: w, work } = &layer.mixer else { continue };
            let (s, h) = self.snapshot_of(b.workspace.selected(), r);
            copy(e, s, work.state, STATE_BYTES)?;
            copy(e, h, work.history, HISTORY_BYTES)?;
            copy(e, self.archive_of(r), self.qkv.slice, self.archive_bytes)?;
            e.buffer_barrier()?;
            let lane = RecurrentLane { column: 0, start, n: keep, history: work.history, state: work.state };
            self.recurrent_chain(e, w, &[lane], keep)?;
            r += 1;
        }
        Ok(())
    }

    /// The recurrent chain of one layer over the first `n` columns: the
    /// convolution of each lane on its ring, the delta inputs of every
    /// column at once, the delta step of each lane on its state.
    fn recurrent_chain(&self, e: &mut impl Encoder, w: &crate::recurrent_dispatch::Weights,
        lanes: &[RecurrentLane], n: usize) -> io::Result<()>
    {
        for lane in lanes {
            let p = params([lane.n as u32, (lane.start % 3) as u32]);
            e.dispatch(Kernel::PrefillConv, 64, 128, &[self.qkv.at(lane.column), lane.history, w.convolution],
                Some((3, &p[..8])))?;
        }
        e.buffer_barrier()?;
        let eps = EPSILON.to_le_bytes();
        e.dispatch(Kernel::PrefillDeltaInputs, (n * 32) as u32, 32,
            &[self.qkv.slice, self.alpha.slice, self.beta.slice, w.dt_bias, w.a, self.gates.slice], Some((6, &eps)))?;
        e.buffer_barrier()?;
        for lane in lanes {
            let p = params([lane.n as u32]);
            e.dispatch(Kernel::PrefillDeltaStep, 1024, 128,
                &[self.qkv.at(lane.column), self.gates.at(lane.column), lane.state, self.mixed.at(lane.column)],
                Some((4, &p[..4])))?;
        }
        e.buffer_barrier()
    }

    fn project(&self, e: &mut impl Encoder, width: SpecWidth, layout: SpecLayout, weights: &[Slice],
        input: Plane, output: Plane, rows: usize, columns: usize) -> io::Result<()>
    {
        Projection { layout, width, rows: rows as u32, columns: columns as u32,
            x_stride: input.stride as u32, y_stride: output.stride as u32 }
            .encode(e, weights, input.slice, output.slice)
    }

    fn normalize(&self, e: &mut impl Encoder, n: usize, residual: Option<Plane>, weights: Slice) -> io::Result<()> {
        let p = params([EPSILON.to_bits(), u32::from(residual.is_some())]);
        e.dispatch(Kernel::PrefillRms, n as u32, residual_rms::THREADS,
            &[self.hidden.slice, residual.unwrap_or(self.hidden).slice, weights, self.norm.slice], Some((4, &p[..8])))?;
        e.buffer_barrier()
    }

    /// The attention reader of the pass: the `n` query rows at positions
    /// `start..start + n`, each reading its causal prefix, with the arithmetic
    /// of the reader every plain step of the run uses (see
    /// `NativeModel::enable_speculation`): the chunked reader's n-row launch
    /// in a build with `attention-chunked`, the legacy reader's otherwise.
    /// The rows are columns `column..column + n`; each lane calls it once.
    fn attention(&self, e: &mut impl Encoder, plan: &AttentionDispatch, work: &attention_dispatch::Workspace,
        column: usize, start: usize, n: usize) -> io::Result<()>
    {
        #[cfg(feature = "attention-chunked")]
        { let _ = KV_FP16_ENABLED; plan.encode_chunked_rows(e, work, self.qkv.at(column), self.mixed.at(column), start, n) }
        #[cfg(not(feature = "attention-chunked"))]
        {
            let _ = plan;
            let kernel = if KV_FP16_ENABLED { Kernel::PrefillAttentionHalf } else { Kernel::PrefillAttention };
            e.dispatch(kernel, (n * 4) as u32, 128,
                &[self.qkv.at(column), work.key_cache, work.value_cache, self.mixed.at(column)],
                Some((4, &(start as u32).to_le_bytes())))?;
            e.buffer_barrier()
        }
    }

    /// Encode a pass over `ids` at positions `start..start + ids.len()`, with
    /// projections `width` columns wide (columns past `ids.len()` are padding
    /// and change nothing). Leaves each position's logits and token in the
    /// scratch and the state of all `ids.len()` positions in the model.
    pub(crate) fn encode_pass(&self, e: &mut impl Encoder, b: &Bindings, plan: &AttentionDispatch, start: usize,
        ids: &[u32], width: SpecWidth) -> io::Result<()>
    {
        self.encode_lanes(e, b, plan, &[Lane { sequence: b.workspace.selected(), start, ids }], width, true)
    }

    /// Encode one pass over several sequences' lanes, the lanes' IDs in
    /// consecutive columns, with projections `width` columns wide. Leaves
    /// each column's logits and token in the scratch and the state of every
    /// lane's positions in its own sequence. With `archive`, each recurrent
    /// layer's QKV, alpha and beta are archived for a rollback.
    pub(crate) fn encode_lanes(&self, e: &mut impl Encoder, b: &Bindings, plan: &AttentionDispatch, lanes: &[Lane],
        width: SpecWidth, archive: bool) -> io::Result<()>
    {
        let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid speculative pass");
        let n: usize = lanes.iter().map(|l| l.ids.len()).sum();
        if n == 0 || n > width.positions() { return Err(invalid()); }
        for (i, lane) in lanes.iter().enumerate() {
            if lane.ids.is_empty() || lane.start + lane.ids.len() > b.workspace.capacity()
                || b.workspace.persistent_of(lane.sequence).is_none()
                || lanes[..i].iter().any(|other| other.sequence == lane.sequence) {
                return Err(invalid());
            }
        }
        // Each lane's first column.
        let columns: Vec<usize> = lanes.iter().scan(0, |next, l| { let c = *next; *next += l.ids.len(); Some(c) }).collect();
        for (i, &id) in lanes.iter().flat_map(|l| l.ids).enumerate() {
            embedding::encode(e, b.embedding, self.hidden.at(i), id)?;
        }
        e.buffer_barrier()?;
        let first = b.layers().first().ok_or_else(|| io::Error::other("Empty model"))?;
        self.normalize(e, n, None, first.norm)?;
        let mut r = 0;
        for (index, layer) in b.layers().iter().enumerate() {
            match &layer.mixer {
                BoundMixer::Recurrent { weights: w, .. } => {
                    for (tensor, plane, rows) in [(w.qkv, self.qkv, QKV), (w.z, self.z, HIDDEN),
                        (w.alpha, self.alpha, RANK), (w.beta, self.beta, RANK)] {
                        self.project(e, width, SpecLayout::RowBlocks, &[tensor], self.norm, plane, rows, HIDDEN)?;
                    }
                    e.buffer_barrier()?;
                    if archive {
                        copy(e, self.qkv.slice, self.archive_of(r), self.archive_bytes)?;
                        e.buffer_barrier()?;
                    }
                    let mut own = Vec::with_capacity(lanes.len());
                    for (lane, &column) in lanes.iter().zip(&columns) {
                        let Persistent::Recurrent { history, state } = sequence_layer(b, lane.sequence, index)?
                            else { return Err(invalid()) };
                        own.push(RecurrentLane { column, start: lane.start, n: lane.ids.len(),
                            history: history.start, state: state.start });
                    }
                    self.recurrent_chain(e, w, &own, n)?;
                    let eps = EPSILON.to_le_bytes();
                    e.dispatch(Kernel::PrefillDeltaOutput, (n * 32) as u32, 32,
                        &[self.mixed.slice, self.z.slice, w.norm], Some((3, &eps)))?;
                    e.buffer_barrier()?;
                    self.project(e, width, SpecLayout::RowBlocks, &[w.output], self.mixed, self.projected, HIDDEN, HIDDEN)?;
                    r += 1;
                }
                BoundMixer::Attention { weights: w, work } => {
                    self.project(e, width, SpecLayout::RowBlocks, &[w.query_gate], self.norm, self.qkv, 2 * HIDDEN, HIDDEN)?;
                    self.project(e, width, SpecLayout::RowBlocks, &[w.key], self.norm, self.key, KEY_VALUE, HIDDEN)?;
                    self.project(e, width, SpecLayout::RowBlocks, &[w.value], self.norm, self.value, KEY_VALUE, HIDDEN)?;
                    e.buffer_barrier()?;
                    let eps = EPSILON.to_le_bytes();
                    let mut own = Vec::with_capacity(lanes.len());
                    for (lane, &column) in lanes.iter().zip(&columns) {
                        let Persistent::Attention { key, value } = sequence_layer(b, lane.sequence, index)?
                            else { return Err(invalid()) };
                        own.push(attention_dispatch::Workspace { key_cache: key.start, value_cache: value.start, ..*work });
                        let rope = at(work.rotation_table, lane.start * ROTARY_PAIRS * 8);
                        e.dispatch(Kernel::PrefillPrepare, (lane.ids.len() * 20) as u32, 32,
                            &[self.qkv.at(column), self.key.at(column), w.query_norm, w.key_norm, rope], Some((5, &eps)))?;
                    }
                    e.buffer_barrier()?;
                    let pack = if KV_FP16_ENABLED { pack_f16() } else { Kernel::PrefillCacheLive };
                    for ((lane, &column), cache) in lanes.iter().zip(&columns).zip(&own) {
                        let slot = lane.start * crate::attention_inputs::KV_SLOT_BYTES;
                        let (key, value) = (at(cache.key_cache, slot), at(cache.value_cache, slot));
                        e.dispatch(pack, (lane.ids.len() * 2) as u32, 128,
                            &[self.key.at(column), self.value.at(column), key, value], None)?;
                    }
                    e.buffer_barrier()?;
                    // Each call ends with a barrier: the lanes share the partials.
                    for ((lane, &column), cache) in lanes.iter().zip(&columns).zip(&own) {
                        self.attention(e, plan, cache, column, lane.start, lane.ids.len())?;
                    }
                    self.project(e, width, SpecLayout::RowBlocks, &[w.output], self.mixed, self.projected, HIDDEN, HIDDEN)?;
                }
            }
            e.buffer_barrier()?;
            self.normalize(e, n, Some(self.projected), layer.post_attention_norm)?;
            self.project(e, width, SpecLayout::GateUp, &[layer.ffn_gate, layer.ffn_up], self.norm, self.activated,
                INTERMEDIATE, HIDDEN)?;
            e.buffer_barrier()?;
            self.project(e, width, SpecLayout::DownTile, &[layer.ffn_down], self.activated, self.projected,
                HIDDEN, INTERMEDIATE)?;
            e.buffer_barrier()?;
            let next_norm = b.layers().get(index + 1).map_or(b.output_norm, |l| l.norm);
            self.normalize(e, n, Some(self.projected), next_norm)?;
        }
        let low = at(b.output, HIGH_BYTES);
        self.project(e, width, SpecLayout::Vocab, &[b.output, low], self.norm, self.logits, VOCAB, HIDDEN)?;
        e.buffer_barrier()?;
        for i in 0..n {
            output::OutputDispatch::select(e, &output::Workspace {
                normalized: self.norm.at(i), logits: self.logits.at(i), tiles: self.tiles.at(i), token: self.token(i),
            })?;
        }
        e.buffer_barrier()
    }
}

#[cfg(feature = "kv-fp16")]
fn pack_f16() -> Kernel { Kernel::PackKvF16 }
#[cfg(not(feature = "kv-fp16"))]
fn pack_f16() -> Kernel { unreachable!("FP16 K/V needs the kv-fp16 feature") }

/// Sequence `s`'s persistent ranges of layer `layer`.
fn sequence_layer(b: &Bindings, s: usize, layer: usize) -> io::Result<Persistent> {
    b.workspace.persistent_of(s).and_then(|p| p.get(layer)).copied()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "No such sequence"))
}

/// Each recurrent layer's state and history of the selected sequence, in layer order.
fn recurrent(b: &Bindings) -> impl Iterator<Item = (Slice, Slice)> + '_ {
    b.workspace.persistent().iter().filter_map(|p| match *p {
        Persistent::Recurrent { history, state } => Some((state.start, history.start)),
        Persistent::Attention { .. } => None,
    })
}

fn copy(e: &mut impl Encoder, src: Slice, dst: Slice, bytes: usize) -> io::Result<()> {
    debug_assert_eq!(bytes % 16, 0);
    let words = (bytes / 16) as u32;
    e.dispatch(Kernel::SpecCopy, words.div_ceil(256), 256, &[src, dst], Some((2, &words.to_le_bytes())))
}

fn params<const N: usize>(words: [u32; N]) -> [u8; 20] {
    let mut bytes = [0; 20];
    for (out, word) in bytes.chunks_exact_mut(4).zip(words) { out.copy_from_slice(&word.to_le_bytes()); }
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_policy_carries_proposals_only_into_a_pass_they_are_expected_to_repay() {
        assert_eq!(carry(0, 0.9), 0);
        // Proposals that are rarely right are not worth a wider pass.
        assert_eq!(carry(7, 0.05), 0);
        // Proposals that are always right fill the widest pass.
        assert_eq!(carry(7, 0.99), 7);
        assert_eq!(carry(100, 0.99), 7);
        assert_eq!(carry(3, 0.99), 3);
        // In between, four positions repay their cost before eight do.
        assert_eq!(carry(7, 0.35), 3);
        for p in [0.0, 0.05, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0] {
            for k in 0..20 {
                let c = carry(k, p);
                assert!(c <= k && c < MAX_WIDTH);
                if c > 0 {
                    let (_, cost) = PASS_COST.iter().copied().find(|&(w, _)| w > c).unwrap();
                    assert!(expected_tokens(c, p) / cost > 1.0 / PASS_COST[0].1, "p {p} k {k}");
                }
            }
        }
    }

    #[test]
    fn drafts_that_cost_to_make_are_drafted_only_when_they_repay_their_cost() {
        assert_eq!(carry_drafted(0, 0.99, 0.08), 0);
        // Free drafts that are always right fill the widest pass.
        assert_eq!(carry_drafted(7, 0.99, 0.0), 7);
        // Drafts right about two times in three are kept short.
        let short = carry_drafted(7, 0.67, 0.077);
        assert!((1..=3).contains(&short), "{short}");
        // Drafts right nine times in ten, at the high:131072 cost, go longer.
        assert!(carry_drafted(7, 0.9, 0.077) > short);
        // A draft dearer than a plain step is never made.
        assert_eq!(carry_drafted(7, 0.9, 1.0), 0);
        for p in [0.0, 0.3, 0.5, 0.67, 0.8, 0.95, 1.0] {
            for d in [0.0, 0.04, 0.077, 0.135, 0.3] {
                let c = carry_drafted(7, p, d);
                assert!(c < MAX_WIDTH);
                if c > 0 {
                    let (_, cost) = PASS_COST.iter().copied().find(|&(w, _)| w > c).unwrap();
                    assert!(expected_tokens(c, p) / (cost + c as f64 * d) > 1.0, "p {p} d {d}");
                }
                // A dearer draft is never longer.
                assert!(carry_drafted(7, p, d + 0.05) <= c, "p {p} d {d}");
            }
        }
    }

    #[test]
    fn the_acceptance_estimate_follows_judged_proposals_and_drifts_back_when_idle() {
        let mut a = Acceptance::new();
        for _ in 0..30 { a.judge(3, 3); }
        assert!(a.0 > 0.99);
        for _ in 0..30 { a.judge(3, 0); }
        assert!(a.0 < 0.01);
        // Only proposals reached are judged: three kept of seven judges four.
        let mut b = Acceptance(0.5);
        b.judge(7, 3);
        let mut c = Acceptance(0.5);
        for hit in [1.0, 1.0, 1.0, 0.0] { c.0 += Acceptance::WEIGHT * (hit - c.0); }
        assert_eq!(b.0, c.0);
        let low = a.0;
        for _ in 0..20 { a.idle(); }
        assert!(a.0 > low && a.0 < Acceptance::PRIOR);
    }

    #[test]
    fn the_narrowest_pass_that_holds_the_positions_is_chosen() {
        let n = |k| width_for(k).map(SpecWidth::positions);
        assert_eq!([n(1), n(2), n(3), n(4), n(5), n(8), n(9)], [Some(2), Some(2), Some(4), Some(4), Some(8), Some(8), None]);
    }

    #[test]
    fn the_archive_covers_qkv_alpha_and_beta_and_nothing_else() {
        let s = Scratch::new(3, 1);
        assert_eq!(s.alpha.slice.byte_offset, s.qkv.slice.byte_offset + QKV * 4 * MAX_WIDTH);
        assert_eq!(s.archive_bytes, (QKV + 64 + 64) * 4 * MAX_WIDTH);
        assert_eq!(s.hidden.slice.byte_offset, s.qkv.slice.byte_offset + s.archive_bytes);
        assert!(s.snapshot.byte_offset + (STATE_BYTES + HISTORY_BYTES) * RECURRENT_LAYERS <= s.len);
        // Each sequence has its own snapshot, after the one before it.
        let two = Scratch::new(3, 2);
        assert_eq!(two.len - s.len, (STATE_BYTES + HISTORY_BYTES) * RECURRENT_LAYERS);
        assert_eq!(two.snapshot_of(1, 0).0.byte_offset,
            two.snapshot_of(0, RECURRENT_LAYERS - 1).1.byte_offset + HISTORY_BYTES);
        // Strides the prefill kernels assume for each position.
        assert_eq!([s.qkv.stride, s.alpha.stride, s.gates.stride, s.mixed.stride, s.key.stride], [8192, 64, 64, 4096, 1024]);
        for slice in [s.qkv.slice, s.hidden.slice, s.logits.slice, s.archive, s.snapshot] {
            assert_eq!(slice.byte_offset % 256, 0);
        }
    }
}
