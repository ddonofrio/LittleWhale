//! The MTP head on the GPU, next to a resident [`NativeModel`]: its own
//! weights and K/V cache in buffers of its own, the trunk's embedding, output
//! matrix and decode scratch borrowed. A child of `native_model`, so that it
//! encodes into the session's command buffers with the session's pipelines.
//!
//! Buffers. The head's buffer table follows the trunk's in every encoder it
//! uses: a head slice of buffer i binds as buffer `base + i`, `base` being the
//! trunk's buffer count at encoding time ([`crate::mtp::rebase`]).
//!
//! Scratch. Between two trunk steps the trunk's decode scratch is dead: the
//! next step writes every range before reading it. The head computes in it
//! (the normalized vector, Q/gate, mixed, projected, the attention partials,
//! the logits, the arg-max tiles and the `vocab-prune` arena past its norms)
//! and keeps in its own buffer only what must survive: its K/V cache, its
//! residual stream, its output row, the pending hidden state and its drafted
//! IDs. It never writes the trunk's hidden vector, recurrent state, K/V cache
//! or selected token, so drafting leaves the generated tokens unchanged.
//!
//! Positions. The head's cache slot for absolute position p is `p - origin`.
//! With origin 0 the head has seen every position; with origin P its cache
//! starts empty at position P. Rotation always uses the absolute position,
//! so scores are those of an engine whose head cache started at P.
use std::{fs::File, path::Path};
use crate::{
    attention_dispatch::{self as attention, AttentionDispatch, AttentionPath, KvSharing},
    attention_inputs::{KvSlot, KV_FP16_ENABLED, ROTARY_PAIRS},
    embedding,
    ffn::{self, FfnDispatch},
    metal::{project_q8, Encoder, Kernel, Q8Dispatch, ATTENTION_INPUTS_THREADGROUPS, ATTENTION_INPUTS_THREADS_PER_GROUP},
    mtp::{self as head, rebase, DraftVocab, HeadPlan, MAX_DRAFT, MAX_VARIANTS},
    output::{self, OutputDispatch},
    qwen35::{VOCABULARY, WIDTH},
    residual_rms,
};
use super::*;

extern "C" {
    fn lwie_metal_gpu_seconds(command: *const c_void) -> f64;
}

const EPSILON: f32 = 1e-6;
const WIDTH_BYTES: usize = WIDTH as usize * size_of::<f32>();
const ROTATION_ROW_BYTES: usize = ROTARY_PAIRS * 2 * size_of::<f32>();

/// Offsets inside the `vocab-prune` arena and weights (see `vocab_prune.rs`).
#[cfg(feature = "vocab-prune")]
mod prune {
    pub const ROWS: usize = crate::qwen35::VOCABULARY as usize;
    pub const HIGH_BYTES: usize = ROWS * 128 * 18;
    const TILES: usize = ROWS.div_ceil(1024);
    pub const BOUNDS: usize = ROWS * 8;
    pub const PARTIAL: usize = ROWS * 12;
    pub const NORM: usize = ROWS * 16 + TILES * 32 + 32;
}

/// Where a token the head embeds comes from.
#[derive(Clone, Copy, Debug)]
pub enum Token {
    /// An ID the host knows.
    Host(u32),
    /// Four bytes on the GPU, as a slice of the encoder's buffer table.
    Device(Slice),
}

/// Arg-max of the first `rows` scores into `token`, ties to the smallest ID,
/// with the trunk's two reduction kernels. Ends behind a barrier.
fn encode_argmax(e: &mut impl Encoder, scores: Slice, tiles: Slice, token: Slice, rows: u32) -> io::Result<()> {
    let groups = rows.div_ceil(512);
    e.dispatch(Kernel::ArgmaxTiles, groups, 128, &[scores, tiles], Some((2, &rows.to_le_bytes())))?;
    e.buffer_barrier()?;
    e.dispatch(Kernel::ArgmaxFinal, 1, 128, &[tiles, token], Some((2, &groups.to_le_bytes())))?;
    e.buffer_barrier()
}

fn bad(message: &'static str) -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, message) }

pub struct MtpHead {
    plan: HeadPlan,
    buffers: Vec<OwnedMetal>,
    attention: AttentionDispatch,
    ffn: FfnDispatch,
    output: OutputDispatch,
    eh_proj: Q8Dispatch,
    kv: Q8Dispatch,
    epsilon: [u8; 4],
    capacity: usize,
    origin: usize,
    variants: Vec<DraftVocab>,
    rows: Vec<Option<Q8Dispatch>>,
}

/// What one shadow step returns: the trunk's greedy token and, per
/// vocabulary variant, the head's draft of the tokens after it.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Shadow {
    pub next: u32,
    pub drafts: Vec<Vec<u32>>,
}

/// One timed piece of the head's work, encoded alone in a command buffer.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Part {
    /// A draft chain of `k` tokens with one vocabulary variant.
    Chain { variant: usize, k: usize },
    /// The input stage and the head's layer for one token, no vocabulary.
    Layer,
    /// One vocabulary step on the head's last output row.
    Vocab { variant: usize },
    /// The catch-up (input stage, K and V) of `rows` positions.
    CatchUp { rows: usize },
}

impl MtpHead {
    /// Read the 15 head tensors from the GGUF at `path` into resident
    /// buffers sized for the model's context capacity, with the trunk's FFN
    /// layouts. Refuses a file without a valid head, naming the tensor, and a
    /// total that exceeds Metal's recommended working set.
    pub fn load(model: &NativeModel, path: impl AsRef<Path>) -> io::Result<Self> {
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        let mut reader = io::BufReader::new(file);
        let directory = head::read_head(&mut reader, len)?;
        let layout = head::bind_head(&directory)?;
        let device = object(unsafe { lwie_metal_device() }, "No Apple Silicon Metal device")?;
        let limit = unsafe { lwie_metal_max_buffer(device.0) }.min(isize::MAX as usize);
        let capacity = model.bindings.workspace.capacity();
        let plan = HeadPlan::new(&layout, capacity, limit)?;
        let trunk = model.bindings.buffer_lengths().iter().map(|&n| n as u64).sum::<u64>();
        let recommended = unsafe { lwie_metal_working_set(device.0) };
        if recommended != 0 && trunk + plan.resident_bytes() > recommended {
            return Err(io::Error::other(format!("LWIE with the MTP head needs {} resident bytes; Metal recommends at most {recommended}",
                trunk + plan.resident_bytes())));
        }
        let mut buffers = Vec::with_capacity(plan.buffer_lengths().len());
        for &len in plan.buffer_lengths() {
            buffers.push(object(unsafe { lwie_metal_shared_buffer(device.0, len) }, "Couldn't allocate MTP head memory")?);
        }
        let mut packed = Vec::new();
        for item in plan.uploads() {
            reader.seek(SeekFrom::Start(item.source_offset))?;
            let dest = buffer_bytes(&mut buffers, item.destination, item.byte_len)?;
            #[cfg(feature = "ffn-down-tile")]
            if item.tile_down {
                crate::weights::load_tiled_down(&mut reader, dest)?;
                continue;
            }
            if item.split_ffn {
                packed.resize(item.byte_len, 0);
                reader.read_exact(&mut packed)?;
                crate::weights::split_q8_planes(&packed, dest)?;
            } else {
                reader.read_exact(dest)?;
            }
        }
        let mut result = Self {
            plan, buffers,
            attention: AttentionDispatch::new(capacity, EPSILON)?,
            ffn: FfnDispatch::new()?,
            output: OutputDispatch::new()?,
            eh_proj: Q8Dispatch::new(WIDTH as usize, 2 * WIDTH as usize)?,
            kv: Q8Dispatch::new(crate::qwen35::KV_WIDTH as usize, WIDTH as usize)?,
            epsilon: EPSILON.to_le_bytes(),
            capacity, origin: 0,
            variants: Vec::new(), rows: Vec::new(),
        };
        result.set_variants(&[DraftVocab::Exact])?;
        result.reset(0)?;
        Ok(result)
    }

    /// Extra resident bytes: weights, K/V cache and work ranges.
    pub fn resident_bytes(&self) -> u64 { self.plan.resident_bytes() }

    /// The vocabulary variants drafts are made with, one chain each.
    pub fn set_variants(&mut self, variants: &[DraftVocab]) -> io::Result<()> {
        if variants.is_empty() || variants.len() > MAX_VARIANTS { return Err(bad("One to four MTP vocabulary variants")); }
        let mut rows = Vec::with_capacity(variants.len());
        for &variant in variants {
            if matches!(variant, DraftVocab::High(_)) && !cfg!(feature = "vocab-prune") {
                return Err(io::Error::new(io::ErrorKind::Unsupported, "The high-plane MTP vocabulary needs vocab-prune"));
            }
            rows.push(match variant {
                DraftVocab::Rows(n) => Some(Q8Dispatch::new(n as usize, WIDTH as usize)?),
                _ => None,
            });
        }
        self.variants = variants.to_vec();
        self.rows = rows;
        Ok(())
    }

    pub fn variants(&self) -> &[DraftVocab] { &self.variants }

    /// Choose the head's attention reader as the trunk's is chosen.
    pub fn set_attention_path(&mut self, path: AttentionPath) -> io::Result<()> { self.attention.set_attention_path(path) }
    pub fn set_kv_sharing(&mut self, policy: KvSharing) -> io::Result<()> { self.attention.set_kv_sharing(policy) }

    /// Start a new sequence whose head cache begins at absolute position
    /// `origin` (0: the head sees every position). Zeroes the pending hidden
    /// state, as the reference engine does before the first position. Call
    /// it with the model's own reset.
    pub fn reset(&mut self, origin: usize) -> io::Result<()> {
        if origin >= self.capacity { return Err(bad("MTP head origin outside the context")); }
        let work = *self.plan.work();
        buffer_bytes(&mut self.buffers, work.pending, WIDTH_BYTES)?.fill(0);
        buffer_bytes(&mut self.buffers, work.no_cutoff, 16)?.fill(0xff);
        self.origin = origin;
        Ok(())
    }

    fn slice(&self, local: Slice, base: usize) -> Slice { rebase(local, base) }

    fn at(slice: Slice, bytes: usize) -> Slice { Slice { byte_offset: slice.byte_offset + bytes, ..slice } }

    fn slot(&self, position: usize) -> io::Result<KvSlot> {
        let local = position.checked_sub(self.origin).ok_or_else(|| bad("Position before the MTP head's origin"))?;
        KvSlot::new(local, self.capacity).ok_or_else(|| bad("Position outside the MTP head's cache"))
    }

    /// Input stage: embed `token`, `[RMSNorm(e)·enorm, RMSNorm(hidden)·hnorm]`,
    /// `eh_proj` into the residual, `RMSNorm(residual)·attn_norm` into the
    /// trunk's normalized scratch. Ends behind a barrier.
    fn encode_input(&self, e: &mut impl Encoder, b: &Bindings, base: usize, token: Token, hidden: Slice) -> io::Result<()> {
        let (w, k) = (self.plan.weights(), self.plan.work());
        let embedded = self.slice(k.embedding, base);
        match token {
            Token::Host(id) => embedding::encode(e, b.embedding, embedded, id)?,
            Token::Device(id) => e.dispatch(Kernel::MtpEmbed, 32, 128, &[b.embedding, id, embedded], None)?,
        }
        e.buffer_barrier()?;
        let concat = self.slice(k.concat, base);
        residual_rms::encode(e, embedded, None, self.slice(w.enorm, base), concat, EPSILON)?;
        residual_rms::encode(e, hidden, None, self.slice(w.hnorm, base), Self::at(concat, WIDTH_BYTES), EPSILON)?;
        e.buffer_barrier()?;
        let residual = self.slice(k.residual, base);
        project_q8(e, &self.eh_proj, self.slice(w.eh_proj, base), concat, residual)?;
        e.buffer_barrier()?;
        residual_rms::encode(e, residual, None, self.slice(w.attn_norm, base), b.workspace.ffn().normalized, EPSILON)?;
        e.buffer_barrier()
    }

    /// Catch-up after the input stage: K and V of `position` into the head's
    /// cache, K normalized and rotated, as the trunk's attention layers store
    /// them. The query heads are not projected; the preparation kernel
    /// normalizes whatever the Q/gate scratch holds and nothing reads it.
    fn encode_kv(&self, e: &mut impl Encoder, b: &Bindings, base: usize, position: usize) -> io::Result<()> {
        let (w, k) = (self.plan.weights(), self.plan.work());
        let slot = self.slot(position)?;
        let key = Self::at(self.slice(k.key_cache, base), slot.byte_offset);
        let value = Self::at(self.slice(k.value_cache, base), slot.byte_offset);
        let scratch = b.workspace.attention(3).ok_or_else(|| bad("Layer 3 is not an attention layer"))?;
        let (key_projection, value_projection) = if KV_FP16_ENABLED { (scratch.output, scratch.mixed) } else { (key, value) };
        let normalized = b.workspace.ffn().normalized;
        project_q8(e, &self.kv, self.slice(w.k, base), normalized, key_projection)?;
        project_q8(e, &self.kv, self.slice(w.v, base), normalized, value_projection)?;
        e.buffer_barrier()?;
        let rotation = Self::at(b.workspace.rotation().start, position * ROTATION_ROW_BYTES);
        e.dispatch(Kernel::PrepareHeads, ATTENTION_INPUTS_THREADGROUPS, ATTENTION_INPUTS_THREADS_PER_GROUP,
            &[scratch.query_gate, key_projection, self.slice(w.q_norm, base), self.slice(w.k_norm, base), rotation],
            Some((5, &self.epsilon)))?;
        e.buffer_barrier()?;
        #[cfg(feature = "kv-fp16")]
        if KV_FP16_ENABLED {
            e.dispatch(Kernel::PackKvF16, 2, 128, &[scratch.output, scratch.mixed, key, value], None)?;
            e.buffer_barrier()?;
        }
        Ok(())
    }

    /// The head's decoder block after the input stage, at `position`:
    /// attention over the head's cache (writing its K/V slot), the residual,
    /// the SwiGLU FFN, the residual, then `RMSNorm·shared_head_norm` into the
    /// head's output row. Ends behind a barrier.
    fn encode_layer(&self, e: &mut impl Encoder, b: &Bindings, base: usize, position: usize) -> io::Result<()> {
        let (w, k) = (self.plan.weights(), self.plan.work());
        self.slot(position)?;
        let mut work = b.workspace.attention(3).ok_or_else(|| bad("Layer 3 is not an attention layer"))?;
        work.key_cache = self.slice(k.key_cache, base);
        work.value_cache = self.slice(k.value_cache, base);
        work.rotation_table = Self::at(work.rotation_table, self.origin * ROTATION_ROW_BYTES);
        let weights = attention::Weights {
            query_gate: self.slice(w.q, base), key: self.slice(w.k, base), value: self.slice(w.v, base),
            query_norm: self.slice(w.q_norm, base), key_norm: self.slice(w.k_norm, base), output: self.slice(w.output, base),
        };
        self.attention.encode(e, &weights, &work, position - self.origin)?;
        let scratch = b.workspace.ffn();
        let residual = self.slice(k.residual, base);
        residual_rms::encode(e, residual, Some(scratch.projected), self.slice(w.post_attention_norm, base),
            scratch.normalized, EPSILON)?;
        e.buffer_barrier()?;
        self.ffn.encode(e, &ffn::Weights {
            gate: self.slice(w.ffn_gate, base), up: self.slice(w.ffn_up, base), down: self.slice(w.ffn_down, base),
        }, &scratch)?;
        residual_rms::encode(e, residual, Some(scratch.projected), self.slice(w.shared_head_norm, base),
            self.slice(k.hidden_out, base), EPSILON)?;
        e.buffer_barrier()
    }

    /// Choose a token from the head's output row with `variant`, into `token`.
    fn encode_vocab(&self, e: &mut impl Encoder, b: &Bindings, base: usize, variant: usize, token: Slice) -> io::Result<()> {
        let k = self.plan.work();
        let scratch = b.workspace.output();
        let work = output::Workspace {
            normalized: self.slice(k.hidden_out, base), logits: scratch.logits, tiles: scratch.tiles, token,
        };
        match self.variants.get(variant).copied().ok_or_else(|| bad("No such MTP vocabulary variant"))? {
            DraftVocab::Exact => {
                #[cfg(feature = "vocab-prune")]
                if let Some(arena) = b.vocab_prune {
                    crate::vocab_prune::encode(e, b.output, &work, arena)?;
                    OutputDispatch::select(e, &work)?;
                    return e.buffer_barrier();
                }
                self.output.encode(e, b.output, &work)?;
                e.buffer_barrier()
            }
            DraftVocab::Rows(rows) => {
                #[cfg(feature = "vocab-prune")]
                if let Some(arena) = b.vocab_prune {
                    // Exact Q8_0 scores of the first rows: a NaN cutoff prunes none.
                    let high = Slice { byte_offset: b.output.byte_offset + prune::HIGH_BYTES, ..b.output };
                    e.dispatch(Kernel::VocabExactKept, rows / 4, 128, &[b.output, high, work.normalized,
                        Self::at(arena, prune::BOUNDS), self.slice(k.no_cutoff, base), work.logits], None)?;
                    e.buffer_barrier()?;
                    return encode_argmax(e, work.logits, work.tiles, work.token, rows);
                }
                let shape = self.rows[variant].as_ref().ok_or_else(|| bad("Missing MTP row projection"))?;
                project_q8(e, shape, b.output, work.normalized, work.logits)?;
                e.buffer_barrier()?;
                encode_argmax(e, work.logits, work.tiles, work.token, rows)
            }
            DraftVocab::High(_rows) => {
                #[cfg(feature = "vocab-prune")]
                if let Some(arena) = b.vocab_prune {
                    let norm = Self::at(arena, prune::NORM);
                    let partial = Self::at(arena, prune::PARTIAL);
                    e.dispatch(Kernel::VocabNorm, 1, 128, &[work.normalized, norm], None)?;
                    e.buffer_barrier()?;
                    e.dispatch(Kernel::VocabHigh, _rows / 4, 128, &[b.output, work.normalized, arena, partial,
                        Self::at(arena, prune::BOUNDS), norm], None)?;
                    e.buffer_barrier()?;
                    return encode_argmax(e, partial, work.tiles, work.token, _rows);
                }
                Err(io::Error::new(io::ErrorKind::Unsupported, "The high-plane MTP vocabulary needs vocab-prune"))
            }
        }
    }

    fn token_slot(&self, base: usize, variant: usize, index: usize) -> Slice {
        Self::at(self.slice(self.plan.work().tokens, base), (variant * MAX_DRAFT + index) * size_of::<u32>())
    }

    /// Draft `k` tokens after `anchor` with vocabulary `variant`.
    ///
    /// The caller has encoded, before this call and behind a buffer barrier:
    /// `anchor`, the token at absolute `position` (the trunk's selected token,
    /// on the host or in a four-byte device slice), and `hidden`, a row of
    /// 4,096 FP32 holding the trunk's final normalized hidden state (after
    /// `output_norm`) at `position - 1`, the position whose logits chose the
    /// anchor. The head's cache must hold every position from its origin to
    /// `position - 1` ([`Self::encode_catch_up`]). `hidden` may be the
    /// trunk's normalized scratch only if nothing has overwritten it since;
    /// [`Self::encode_keep`] keeps it in the head's pending row.
    ///
    /// It leaves, behind a barrier: draft i (i < k) in the head's token slot
    /// `(variant, i)` ([`Self::read_drafts`]), the head's K/V slots `position`
    /// to `position + k - 1` written (slot `position` with the same values a
    /// catch-up of the anchor writes; later ones are the drafts' own and are
    /// overwritten by the catch-up before any read), the head's output row
    /// holding the last draft's hidden state, and the trunk's scratch dirty.
    /// The trunk's hidden vector, state, caches and selected token are untouched.
    pub fn encode_draft(&self, e: &mut impl Encoder, b: &Bindings, base: usize, anchor: Token, hidden: Slice,
                        position: usize, k: usize, variant: usize) -> io::Result<()> {
        if k == 0 || k > MAX_DRAFT || variant >= self.variants.len() { return Err(bad("Invalid MTP draft length or variant")); }
        self.slot(position + k - 1)?;
        let hidden_out = self.slice(self.plan.work().hidden_out, base);
        for i in 0..k {
            let token = if i == 0 { anchor } else { Token::Device(self.token_slot(base, variant, i - 1)) };
            self.encode_input(e, b, base, token, if i == 0 { hidden } else { hidden_out })?;
            self.encode_layer(e, b, base, position + i)?;
            self.encode_vocab(e, b, base, variant, self.token_slot(base, variant, i))?;
        }
        Ok(())
    }

    /// Bring the head's cache up to date for positions the trunk accepted:
    /// token `tokens[r]` at absolute position `start + r`, paired with
    /// `hidden + r * stride`, the trunk's final normalized hidden state at
    /// position `start + r - 1` (for r = 0, the state before the pass, which
    /// [`Self::encode_keep`] keeps in the pending row: pass `self.pending(base)`
    /// with a stride of 0 for a single position). Positions before the
    /// head's origin are skipped. Leaves the K/V slots written behind a
    /// barrier and the trunk's scratch dirty.
    pub fn encode_catch_up(&self, e: &mut impl Encoder, b: &Bindings, base: usize, start: usize, tokens: &[u32],
                           hidden: Slice, stride: usize) -> io::Result<()> {
        for (r, &id) in tokens.iter().enumerate() {
            if start + r < self.origin { continue; }
            self.encode_input(e, b, base, Token::Host(id), Self::at(hidden, r * stride))?;
            self.encode_kv(e, b, base, start + r)?;
        }
        Ok(())
    }

    /// Copy a 4,096-float row (the trunk's final normalized hidden state of
    /// the last accepted position) into the head's pending row. Behind a barrier.
    pub fn encode_keep(&self, e: &mut impl Encoder, base: usize, source: Slice) -> io::Result<()> {
        e.dispatch(Kernel::MtpCopy, 32, 128, &[source, self.pending(base)], None)?;
        e.buffer_barrier()
    }

    /// The pending row in the encoder's table.
    pub fn pending(&self, base: usize) -> Slice { self.slice(self.plan.work().pending, base) }

    /// Read the drafts of every variant after the command that made them completed.
    pub fn read_drafts(&mut self, k: usize) -> io::Result<Vec<Vec<u32>>> {
        let tokens = self.plan.work().tokens;
        let bytes = buffer_bytes(&mut self.buffers, tokens, MAX_VARIANTS * MAX_DRAFT * 4)?;
        Ok((0..self.variants.len()).map(|v| (0..k).map(|i| {
            let at = (v * MAX_DRAFT + i) * 4;
            u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap())
        }).collect()).collect())
    }

    fn handles(&self, model: &NativeModel) -> Vec<*const c_void> {
        model.handles.iter().copied().chain(self.buffers.iter().map(|b| b.0)).collect()
    }

    /// Plain greedy step with the head alongside, in one command buffer and
    /// with the trunk's work unchanged: consume `tokens` serially as
    /// [`NativeModel::greedy`] does without blocked prefill, catching the
    /// head up at every position from its origin and keeping each final
    /// hidden state; then, if `k > 0`, draft `k` tokens after the selected
    /// one with every variant. Returns the trunk's token and the drafts.
    pub fn shadow_greedy(&mut self, model: &mut NativeModel, tokens: &[u32], k: usize) -> io::Result<Shadow> {
        let end = model.position.checked_add(tokens.len())
            .filter(|&end| end + k <= model.bindings.workspace.capacity() && end <= self.capacity)
            .ok_or_else(|| bad("Decode context capacity exceeded"))?;
        if tokens.is_empty() { return Err(bad("Expected at least one token")); }
        if model.poisoned { return Err(io::Error::other("Reset the session after a failed Metal submission")); }
        if tokens.iter().any(|&id| u64::from(id) >= VOCABULARY) { return Err(bad("Token outside the supported vocabulary")); }
        let handles = self.handles(model);
        let base = model.handles.len();
        let command = Pending::begin(&model.queue)?;
        {
            let mut e = unsafe { MetalEncoder::new(command.encoder.0, &model.pipelines, &handles)? };
            let b = &model.bindings;
            let pending = self.pending(base);
            for (i, &id) in tokens.iter().enumerate() {
                let position = model.position + i;
                self.encode_catch_up(&mut e, b, base, position, &[id], pending, 0)?;
                if i + 1 == tokens.len() {
                    model.dispatch.encode_greedy(&mut e, b, position, id)?;
                    e.buffer_barrier()?;
                } else {
                    model.dispatch.encode_token(&mut e, b, position, id)?;
                }
                self.encode_keep(&mut e, base, b.workspace.ffn().normalized)?;
            }
            if k > 0 {
                for variant in 0..self.variants.len() {
                    self.encode_draft(&mut e, b, base, Token::Device(b.workspace.output().token), pending, end, k, variant)?;
                }
            }
        }
        model.poisoned = true;
        command.finish()?;
        let next = model.read_selected_token(end)?;
        Ok(Shadow { next, drafts: self.read_drafts(k)? })
    }

    /// GPU time in milliseconds of one `part` encoded alone, after a
    /// [`Self::shadow_greedy`] left the anchor in the trunk's token slot and
    /// its hidden state in the pending row. Writes only head slots at or past
    /// the model's position and dead scratch, so generation can continue.
    pub fn time(&mut self, model: &mut NativeModel, part: Part) -> io::Result<f64> {
        let position = model.position;
        let handles = self.handles(model);
        let base = model.handles.len();
        let mut command = Pending::begin(&model.queue)?;
        {
            let mut e = unsafe { MetalEncoder::new(command.encoder.0, &model.pipelines, &handles)? };
            let b = &model.bindings;
            let anchor = Token::Device(b.workspace.output().token);
            match part {
                Part::Chain { variant, k } => self.encode_draft(&mut e, b, base, anchor, self.pending(base), position, k, variant)?,
                Part::Layer => {
                    self.encode_input(&mut e, b, base, anchor, self.pending(base))?;
                    self.encode_layer(&mut e, b, base, position)?;
                }
                Part::Vocab { variant } => self.encode_vocab(&mut e, b, base, variant, self.token_slot(base, variant, 0))?,
                Part::CatchUp { rows } => {
                    self.slot(position + rows - 1)?;
                    let ids = vec![0; rows];
                    self.encode_catch_up(&mut e, b, base, position, &ids, self.pending(base), 0)?;
                }
            }
        }
        command.end();
        let mut error = [0; 1024];
        if unsafe { lwie_metal_submit(command.buffer.0, error.as_mut_ptr(), error.len()) } != 0 {
            model.poisoned = true;
            return Err(setup_error("Metal command", &error));
        }
        Ok(unsafe { lwie_metal_gpu_seconds(command.buffer.0) } * 1000.0)
    }
}

/// Shadow drafting over a whole generation: every token plain greedy
/// generation produces, with the drafts made right after it.
pub struct ShadowRun {
    pub output: Vec<u32>,
    /// `drafts[variant][j]`: drafted right after `output[j]`, guessing `output[j + 1..]`.
    pub drafts: Vec<Vec<Vec<u32>>>,
    pub seconds: f64,
}

/// Generate up to `max` tokens from `prompt` one step at a time, drafting `k`
/// tokens with every variant at every step, until `eos` (kept) or `max`.
/// Resets the model and the head (origin 0, or the prompt's length when
/// `empty_start`).
pub fn shadow_generate(model: &mut NativeModel, head: &mut MtpHead, prompt: &[u32], max: usize, k: usize,
                       eos: Option<u32>, empty_start: bool) -> io::Result<ShadowRun> {
    model.reset()?;
    head.reset(if empty_start { prompt.len() } else { 0 })?;
    let started = std::time::Instant::now();
    let mut output = Vec::with_capacity(max);
    let mut drafts = vec![Vec::with_capacity(max); head.variants().len()];
    let mut step = head.shadow_greedy(model, prompt, k)?;
    loop {
        output.push(step.next);
        for (v, d) in step.drafts.into_iter().enumerate() { drafts[v].push(d); }
        if output.len() == max || Some(step.next) == eos { break; }
        step = head.shadow_greedy(model, &[step.next], k)?;
    }
    Ok(ShadowRun { output, drafts, seconds: started.elapsed().as_secs_f64() })
}

/// The draft length the console's shadow mode asks for: `Some(k)` when
/// `LWIE_MTP_GGUF` names the head's file (`LWIE_MTP_DRAFT`, default 4).
pub fn draft_length_from_env() -> io::Result<Option<usize>> {
    if std::env::var_os("LWIE_MTP_GGUF").is_none() { return Ok(None); }
    match std::env::var("LWIE_MTP_DRAFT") {
        Err(std::env::VarError::NotPresent) => Ok(Some(4)),
        Ok(raw) => raw.parse().ok().filter(|k| (1..=MAX_DRAFT).contains(k)).map(Some)
            .ok_or_else(|| bad("LWIE_MTP_DRAFT must be 1 to 8")),
        Err(error) => Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
    }
}

/// The console's shadow mode: load the head named by `LWIE_MTP_GGUF`,
/// generate plainly while drafting `k` tokens per step with the variants of
/// `LWIE_MTP_VOCAB` (default `exact`), with the head's cache starting at the
/// first position or, with `LWIE_MTP_START=generated`, at the first
/// generated token; then print the output IDs and, per variant, the
/// acceptance a speculative loop would have seen.
pub fn shadow_console(model: &mut NativeModel, ids: &[u32], max: usize, k: usize, eos: u32) -> io::Result<()> {
    let path = std::env::var_os("LWIE_MTP_GGUF").ok_or_else(|| bad("LWIE_MTP_GGUF names the MTP head's GGUF"))?;
    let variants = DraftVocab::parse_list(&std::env::var("LWIE_MTP_VOCAB").unwrap_or_else(|_| "exact".into()))?;
    let empty_start = match std::env::var("LWIE_MTP_START").as_deref() {
        Ok("generated") => true,
        Ok("prompt") | Err(_) => false,
        Ok(_) => return Err(bad("LWIE_MTP_START must be prompt or generated")),
    };
    let loaded = std::time::Instant::now();
    let mut head = MtpHead::load(model, path)?;
    head.set_variants(&variants)?;
    if let Ok(raw) = std::env::var("LWIE_ATTENTION") { head.set_attention_path(raw.parse()?)?; }
    if let Ok(raw) = std::env::var("LWIE_KV_SHARING") { head.set_kv_sharing(raw.parse()?)?; }
    eprintln!("mtp_load_ms={:.1} mtp_resident_bytes={}", loaded.elapsed().as_secs_f64() * 1000.0, head.resident_bytes());
    let run = shadow_generate(model, &mut head, ids, max, k, Some(eos), empty_start)?;
    println!("output_ids={:?}", run.output);
    println!("mtp_shadow draft={k} start={} steps={} seconds={:.1}",
        if empty_start { "generated" } else { "prompt" }, run.output.len(), run.seconds);
    for (variant, drafts) in variants.iter().zip(&run.drafts) {
        let name = format!("{variant:?}");
        for window in [run.output.len().min(301), run.output.len()] {
            let a = head::acceptance(ids, &run.output[..window], &drafts[..window], k)?;
            let raw: Vec<String> = a.matched.iter().map(|&(m, n)| format!("{:.3}", m as f64 / n.max(1) as f64)).collect();
            println!("mtp variant={name} window={window} raw_match_by_position=[{}]", raw.join(","));
            for n in 1..=k {
                let r = &a.loops[n - 1];
                let by: Vec<String> = a.accepted_by_position(n).iter().map(|x| format!("{x:.3}")).collect();
                println!("mtp variant={name} window={window} n={n} passes={} accepted={} tokens_per_pass={:.3} accepted_by_position=[{}]",
                    r.passes, r.accepted, a.tokens_per_pass(n), by.join(","));
            }
        }
        println!("mtp_drafts variant={name} {:?}", drafts);
    }
    Ok(())
}

#[cfg(test)]
mod measurement {
    use super::*;
    use std::{env, io::BufReader};

    fn median(values: &mut [f64]) -> f64 {
        values.sort_by(f64::total_cmp);
        values[values.len() / 2]
    }

    /// GPU time of the head's pieces, each in a command buffer of its own,
    /// at 13 tokens of context (Don Quixote) and at 3,000 (the Python
    /// fixture). Rounds alternate the order of the pieces; an A/A pair of the
    /// one-token chain gives the instrument's noise.
    #[test]
    #[ignore = "loads OmniCoder and the MTP head and times Metal work; requires exclusive inference access"]
    fn measure_draft_cost() {
        let file = File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size = file.metadata().unwrap().len();
        let mut reader = BufReader::new(file);
        let tokenizer = crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader, size).unwrap()).unwrap();
        let python = crate::text::encode(&tokenizer, include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(), 3000);
        let quijote = [1642, 632, 32779, 401, 1147, 855, 6245, 11, 401, 185523, 12371, 874, 220];
        let rounds: usize = env::var("LWIE_TEST_ROUNDS").map_or(21, |v| v.parse().unwrap());
        let mut model = NativeModel::load(reader, size, 3100).unwrap();
        let mut head = MtpHead::load(&model, env::var_os("LWIE_MTP_GGUF").expect("point at the MTP GGUF")).unwrap();
        let variants = DraftVocab::parse_list(&env::var("LWIE_MTP_VOCAB").unwrap_or_else(|_| "exact".into())).unwrap();
        head.set_variants(&variants).unwrap();
        println!("MTP_COST kv_fp16={KV_FP16_ENABLED} resident_bytes={} variants={variants:?}", head.resident_bytes());
        for (name, prompt) in [("quijote", &quijote[..]), ("python", &python[..])] {
            model.reset().unwrap();
            head.reset(0).unwrap();
            let shadow = head.shadow_greedy(&mut model, prompt, 4).unwrap();
            let mut parts = vec![Part::Layer, Part::CatchUp { rows: 1 }, Part::CatchUp { rows: 4 }];
            for v in 0..variants.len() {
                parts.push(Part::Vocab { variant: v });
                for k in 1..=4 { parts.push(Part::Chain { variant: v, k }); }
            }
            let mut times = vec![Vec::new(); parts.len()];
            let mut noise = Vec::new();
            for _ in 0..2 { for &part in &parts { head.time(&mut model, part).unwrap(); } }
            for round in 0..rounds {
                let order: Vec<usize> = if round % 2 == 0 { (0..parts.len()).collect() } else { (0..parts.len()).rev().collect() };
                for i in order { times[i].push(head.time(&mut model, parts[i]).unwrap()); }
                let a = head.time(&mut model, Part::Chain { variant: 0, k: 1 }).unwrap();
                let b = head.time(&mut model, Part::Chain { variant: 0, k: 1 }).unwrap();
                noise.push((a - b).abs());
            }
            // The timed chains drafted what the shadow step drafted.
            assert_eq!(head.read_drafts(4).unwrap(), shadow.drafts, "{name}: timing changed the drafts");
            for (part, t) in parts.iter().zip(&mut times) {
                let (low, high) = (t.iter().copied().fold(f64::MAX, f64::min), t.iter().copied().fold(f64::MIN, f64::max));
                println!("MTP_COST text={name} context={} part={part:?} gpu_ms median={:.4} min={low:.4} max={high:.4} n={}",
                    prompt.len(), median(t), t.len());
            }
            let worst = noise.iter().copied().fold(0.0, f64::max);
            println!("MTP_COST text={name} context={} aa_chain1_abs_diff_ms median={:.4} max={worst:.4}", prompt.len(), median(&mut noise));
        }
    }
}
