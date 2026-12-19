//! Apple Silicon resident session. Only an explicit load opens the model and
//! allocates Metal resources; each successful step waits once for GPU readback.

use std::{ffi::c_void, mem::size_of, io::{self, Read, Seek, SeekFrom}, ptr, slice};
use crate::{
    attention_dispatch::{AttentionPath, KvSharing, MatrixReader},
    attention_inputs::text_rotation,
    forward::DecodeDispatch,
    gguf,
    metal::Slice,
    model_bindings::Bindings,
    native_encoder::{MetalEncoder, OwnedMetal, Pipelines, setup_error},
    qwen35::VOCABULARY,
};

#[cfg(feature="prefill-hybrid")]
#[path="native_hybrid.rs"]
mod hybrid;

// The MTP head's GPU half: a child module, so that it shares this session's
// buffers, queue and pipelines without widening the session's interface.
#[cfg(feature = "mtp")]
#[path = "mtp_session.rs"]
pub mod mtp;

// Several sequences in one session and the lane pass that advances them
// together: a child module, like the head's, over this session's fields.
#[cfg(feature = "sequences")]
#[path = "sequences.rs"]
pub mod sequences;

// Sampling: the session's half of `crate::sample`.
#[cfg(feature = "sampling")]
#[path = "native_sampling.rs"]
mod sampling;

extern "C" {
    fn lwie_metal_device() -> *const c_void;
    fn lwie_metal_max_buffer(device: *const c_void) -> usize;
    fn lwie_metal_working_set(device: *const c_void) -> u64;
    #[cfg(feature = "prefill-blocked")]
    fn lwie_metal_allocated(device: *const c_void) -> u64;
    #[cfg(feature = "prefill-blocked")]
    fn lwie_metal_is_m5_pro(device: *const c_void) -> bool;
    fn lwie_metal_queue(device: *const c_void) -> *const c_void;
    fn lwie_metal_shared_buffer(device: *const c_void, len: usize) -> *const c_void;
    fn lwie_metal_buffer_range(buffer: *const c_void, offset: usize, len: usize) -> *mut u8;
    fn lwie_metal_begin(queue: *const c_void, cb: *mut *const c_void, ce: *mut *const c_void) -> i32;
    fn lwie_metal_end(encoder: *const c_void);
    fn lwie_metal_submit(command: *const c_void, error: *mut u8, capacity: usize) -> i32;
}

#[cfg(feature = "prefill-blocked")]
struct BlockedPrefill {
    _buffer: OwnedMetal,
    plan: crate::prefill::Plan,
    #[cfg(feature = "sequences")]
    slot: usize,
    #[cfg(feature = "sequences")]
    first_projection: Option<Box<crate::first_projection::Cache>>,
}

/// The attention reader of every step once speculation is enabled: the one
/// whose arithmetic the pass's n-row attention has.
#[cfg(feature = "speculative")]
const SPECULATIVE_PATH: AttentionPath =
    if cfg!(feature = "attention-chunked") { AttentionPath::Chunked } else { AttentionPath::Legacy };

#[cfg(feature = "speculative")]
struct Speculation {
    _buffer: OwnedMetal,
    slot: usize,
    scratch: crate::speculate::Scratch,
}

pub struct NativeModel {
    #[cfg(feature="prefill-fp16")]
    half_prefill:bool,
    #[cfg(feature="prefill-fp16")]
    prefill_attention:crate::attention_dispatch::PrefillAttention,
    #[cfg(feature="prefill-hybrid")]
    hybrid_enabled: bool,
    #[cfg(feature="prefill-hybrid")]
    hybrid_dense: Vec<f32>,
    #[cfg(feature = "prefill-blocked")]
    blocked_prefill: Option<BlockedPrefill>,
    #[cfg(feature = "speculative")]
    speculation: Option<Speculation>,
    #[cfg(feature = "sampling")]
    sampling: sampling::State,
    #[cfg(feature = "prefill-blocked")]
    prefill_enabled: bool,
    #[cfg(feature = "prefill-blocked")]
    resident_bytes: u64,
    #[cfg(any(all(test, feature = "batch-verify"), feature = "prefill-blocked"))]
    device: OwnedMetal,
    bindings: Bindings,
    dispatch: DecodeDispatch,
    queue: OwnedMetal,
    pipelines: Pipelines,
    buffers: Vec<OwnedMetal>,
    handles: Vec<*const c_void>,
    position: usize,
    /// Positions of the sequences that are not selected (`sequences`).
    #[cfg(feature = "sequences")]
    parked: Vec<usize>,
    #[cfg(feature = "sequences")]
    cache_first_projection: bool,
    poisoned: bool,
}

impl NativeModel {
    /// Load the supported GGUF into shared GPU-visible memory. Read directly
    /// into resident buffers, without a second copy of the complete model.
    pub fn load<R: Read + Seek>(reader: R, file_len: u64, capacity: usize) -> io::Result<Self> {
        Self::open(reader, file_len, capacity, 1)
    }

    /// `load` with `sequences` sequences of `capacity` positions each,
    /// sequence 0 selected and reset; the others are reset by the caller.
    fn open<R: Read + Seek>(mut reader: R, file_len: u64, capacity: usize, sequences: usize) -> io::Result<Self> {
        reader.seek(SeekFrom::Start(0))?;
        let directory = gguf::inspect(&mut reader, file_len)?;
        let device = object(unsafe { lwie_metal_device() }, "No Apple Silicon Metal device")?;
        let limit = unsafe { lwie_metal_max_buffer(device.0) };
        let bindings = Bindings::with_sequences(&directory, capacity, limit.min(isize::MAX as usize), sequences)?;
        let bytes = bindings.buffer_lengths().iter().try_fold(0_u64, |sum, &len| {
            sum.checked_add(len as u64).ok_or_else(|| io::Error::other("Metal memory total overflow"))
        })?;
        let recommended = unsafe { lwie_metal_working_set(device.0) };
        if recommended != 0 && bytes > recommended {
            return Err(io::Error::other(format!(
                "LWIE needs {bytes} resident bytes; Metal recommends at most {recommended}"
            )));
        }
        let dispatch = DecodeDispatch::new(&bindings, 1e-6)?;
        let pipelines = unsafe { Pipelines::compile(device.0)? };
        let queue = object(unsafe { lwie_metal_queue(device.0) }, "Couldn't create Metal queue")?;
        let mut buffers = Vec::with_capacity(bindings.buffer_lengths().len());
        for &len in bindings.buffer_lengths() {
            buffers.push(object(
                unsafe { lwie_metal_shared_buffer(device.0, len) },
                "Couldn't allocate shared Metal memory",
            )?);
        }
        let mut packed_ffn = Vec::new();
        for item in bindings.uploads() {
            reader.seek(SeekFrom::Start(item.source_offset))?;
            #[cfg(feature = "vocab-prune")]
            if let Some(arena) = bindings.vocab_prune.filter(|_| item.destination == bindings.output) {
                let (weights, scratch) = buffers.split_at_mut(arena.buffer);
                let dest = buffer_bytes(weights, item.destination, item.byte_len)?;
                let norms = buffer_bytes(scratch, Slice { buffer: 0, ..arena }, VOCABULARY as usize * 8)?;
                crate::vocab_prune::load(&mut reader, dest, norms)?;
                continue;
            }
            let dest = buffer_bytes(&mut buffers, item.destination, item.byte_len)?;
            #[cfg(feature = "ffn-down-tile")]
            if item.tile_down {
                crate::weights::load_tiled_down(&mut reader, dest)?;
                continue;
            }
            if item.split_ffn {
                packed_ffn.resize(item.byte_len, 0);
                reader.read_exact(&mut packed_ffn)?;
                crate::weights::split_q8_planes(&packed_ffn, dest)?;
            } else {
                reader.read_exact(dest)?;
            }
        }
        drop(packed_ffn);
        let rotation = bindings.workspace.rotation();
        let data = buffer_bytes(&mut buffers, rotation.start, rotation.byte_len)?;
        for (position, row) in data.chunks_exact_mut(crate::attention_inputs::ROTARY_PAIRS * 2 * size_of::<f32>()).enumerate() {
            for (dest, value) in row.chunks_exact_mut(4).zip(text_rotation(position as u32).into_iter().flatten()) {
                dest.copy_from_slice(&value.to_le_bytes());
            }
        }

        let handles = buffers.iter().map(|object| object.0).collect();
        let mut model = Self {
            #[cfg(feature="prefill-fp16")]
            half_prefill:false,
            #[cfg(feature="prefill-fp16")]
            prefill_attention:crate::attention_dispatch::PrefillAttention::default(),
            #[cfg(feature="prefill-hybrid")]
            hybrid_enabled: false,
            #[cfg(feature="prefill-hybrid")]
            hybrid_dense: Vec::new(),
            #[cfg(feature = "prefill-blocked")]
            blocked_prefill: None,
            #[cfg(feature = "speculative")]
            speculation: None,
            #[cfg(feature = "sampling")]
            sampling: Default::default(),
            #[cfg(feature = "prefill-blocked")]
            prefill_enabled: false,
            #[cfg(feature = "prefill-blocked")]
            resident_bytes: bytes,
            #[cfg(any(all(test, feature = "batch-verify"), feature = "prefill-blocked"))]
            device,
            #[cfg(feature = "sequences")]
            parked: vec![0; sequences],
            #[cfg(feature = "sequences")]
            cache_first_projection: std::env::var("LWIE_FIRST_PROJECTION_CACHE").as_deref() == Ok("1"),
            bindings, dispatch, queue, pipelines, buffers, handles, position: 0, poisoned: false };
        model.reset()?;
        Ok(model)
    }

    /// Positions the session holds, prompt and generation together.
    pub fn capacity(&self) -> usize { self.bindings.workspace.capacity() }

    /// Bytes the Metal device has allocated for this process.
    #[cfg(feature = "prefill-blocked")]
    pub fn metal_allocated_bytes(&self) -> u64 { unsafe { lwie_metal_allocated(self.device.0) } }

    /// Positions consumed so far.
    pub fn position(&self) -> usize { self.position }

    /// Change the attention cache reader for subsequent tokens without resetting state.
    pub fn set_kv_sharing(&mut self, policy: KvSharing) -> io::Result<()> {
        self.dispatch.set_kv_sharing(policy)
    }

    /// Choose from which table length the matrix attention reader replaces
    /// the chunked one, per query row, for subsequent tokens and passes.
    /// Anything but `Off` needs the attention-matrix feature.
    pub fn set_matrix_reader(&mut self, policy: MatrixReader) -> io::Result<()> {
        self.dispatch.set_matrix_reader(policy)
    }

    /// Choose the chunked or legacy attention reader for subsequent tokens
    /// without resetting state. Chunked needs the attention-chunked feature.
    pub fn set_attention_path(&mut self, path: AttentionPath) -> io::Result<()> {
        #[cfg(feature = "speculative")]
        if self.speculation.is_some() && path != SPECULATIVE_PATH {
            return Err(io::Error::new(io::ErrorKind::Unsupported,
                "Every step of a speculative session reads attention with the pass's arithmetic"));
        }
        self.dispatch.set_attention_path(path)
    }

    /// Allocate the speculative pass's scratch (about 70 MiB) once. From
    /// here on every step, plain ones included, reads attention with the
    /// pass's arithmetic: the chunked reader in a build with
    /// `attention-chunked`, the legacy one otherwise. A plain step with other
    /// arithmetic would leave a state the pass does not reproduce.
    /// Call before blocked prefill allocates its scratch.
    #[cfg(feature = "speculative")]
    pub fn enable_speculation(&mut self) -> io::Result<()> {
        if self.speculation.is_some() { return Ok(()); }
        if self.blocked_prefill.is_some() {
            return Err(io::Error::other("Enable speculation before blocked prefill allocates its scratch"));
        }
        let slot = self.handles.len();
        #[allow(unused_mut)]
        let mut scratch = crate::speculate::Scratch::new(slot, self.bindings.workspace.sequences());
        #[cfg(feature = "sampling")]
        { scratch.top = self.sampling_top(); }
        let limit = unsafe { lwie_metal_max_buffer(self.device.0) };
        let recommended = unsafe { lwie_metal_working_set(self.device.0) };
        if scratch.len > limit || (recommended != 0
            && self.resident_bytes.checked_add(scratch.len as u64).is_none_or(|n| n > recommended)) {
            return Err(io::Error::other("Speculative scratch exceeds the Metal working set"));
        }
        let buffer = object(unsafe { lwie_metal_shared_buffer(self.device.0, scratch.len) },
            "Couldn't allocate speculative scratch")?;
        self.dispatch.set_attention_path(SPECULATIVE_PATH)?;
        self.handles.push(buffer.0);
        self.resident_bytes += scratch.len as u64;
        self.speculation = Some(Speculation { _buffer: buffer, slot, scratch });
        Ok(())
    }

    /// Consume `pass` (the anchor, then the proposals) in one pass, keep the
    /// longest prefix the model agrees with and roll the rest back. The
    /// position advances by `keep`; `next` is the model's token after the
    /// kept IDs, to be the anchor of the next pass. A single ID is a plain
    /// step. The state left is the one plain steps over the kept IDs leave.
    #[cfg(feature = "speculative")]
    pub fn speculate(&mut self, pass: &[u32]) -> io::Result<crate::agreement::Accepted> {
        if pass.len() == 1 {
            let next = self.greedy(pass)?;
            return Ok(crate::agreement::Accepted { keep: 1, next });
        }
        let output = self.run_pass(pass)?;
        let verdict = crate::agreement::agreement(pass, &output)?;
        if verdict.keep < pass.len() { self.replay(verdict.keep)?; }
        self.position += verdict.keep;
        Ok(verdict)
    }

    /// Encode a snapshot and the pass at the current position without moving
    /// it; return the model's token at each position.
    #[cfg(feature = "speculative")]
    fn run_pass(&mut self, ids: &[u32]) -> io::Result<Vec<u32>> {
        if self.poisoned {
            return Err(io::Error::other("Reset the session after a failed Metal submission"));
        }
        if ids.iter().any(|&id| u64::from(id) >= VOCABULARY) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Token outside the supported vocabulary"));
        }
        let spec = self.speculation.as_ref().ok_or_else(|| io::Error::other("Speculation is not enabled"))?;
        let width = crate::speculate::width_for(ids.len())
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "Pass wider than the widest instance"))?;
        if self.position + ids.len() > self.bindings.workspace.capacity() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Decode context capacity exceeded"));
        }
        let command = Pending::begin(&self.queue)?;
        {
            let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &self.handles)? };
            spec.scratch.encode_snapshot(&mut encoder, &self.bindings)?;
            spec.scratch.encode_pass(&mut encoder, &self.bindings, self.dispatch.attention(), self.position, ids, width)?;
        }
        #[cfg(feature = "sampling")]
        self.stage(ids);
        self.poisoned = true;
        command.finish()?;
        let tokens = self.pass_tokens(ids.len())?;
        self.poisoned = false;
        Ok(tokens)
    }

    /// The model's token at each of the `n` positions of the completed pass
    /// that started at the current position: the selected IDs, or with
    /// sampling the tokens drawn from each position's top candidates.
    #[cfg(feature = "speculative")]
    fn pass_tokens(&mut self, n: usize) -> io::Result<Vec<u32>> {
        #[cfg(feature = "sampling")]
        if self.sampling().is_some() { return self.sampled_pass_tokens(n); }
        (0..n).map(|i| {
            let bytes = self.speculation_bytes(self.speculation.as_ref().unwrap().scratch.token(i), 4)?;
            let id = u32::from_le_bytes(bytes.try_into().unwrap());
            if u64::from(id) >= VOCABULARY { return Err(io::Error::other("Metal pass had no valid greedy token")); }
            Ok(id)
        }).collect()
    }

    /// Restore the snapshot of the last pass and replay its first `keep` positions.
    #[cfg(feature = "speculative")]
    fn replay(&mut self, keep: usize) -> io::Result<()> {
        let spec = self.speculation.as_ref().ok_or_else(|| io::Error::other("Speculation is not enabled"))?;
        let command = Pending::begin(&self.queue)?;
        {
            let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &self.handles)? };
            spec.scratch.encode_replay(&mut encoder, &self.bindings, self.position, keep)?;
        }
        self.poisoned = true;
        command.finish()?;
        self.poisoned = false;
        Ok(())
    }

    /// Bytes of the speculative scratch, after the command that wrote them completed.
    #[cfg(feature = "speculative")]
    fn speculation_bytes(&self, range: Slice, len: usize) -> io::Result<&[u8]> {
        let handle = self.handles[self.speculation.as_ref().map_or(usize::MAX, |s| s.slot)];
        let raw = unsafe { lwie_metal_buffer_range(handle, range.byte_offset, len) };
        if raw.is_null() { return Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid scratch range")); }
        Ok(unsafe { slice::from_raw_parts(raw, len) })
    }

    /// Enable the experimental layer-major prompt path. The default and
    /// single-token generation stay serial. Scratch is allocated on demand.
    pub fn set_blocked_prefill(&mut self, enabled: bool) -> io::Result<()> {
        #[cfg(not(feature = "prefill-blocked"))]
        if enabled {
            return Err(io::Error::new(io::ErrorKind::Unsupported,
                "Blocked prefill requires the prefill-blocked Cargo feature"));
        }
        #[cfg(feature = "prefill-blocked")]
        {
            self.prefill_enabled=enabled;
            #[cfg(feature="prefill-hybrid")]
            if !enabled {
                self.hybrid_enabled=false;
                self.hybrid_dense=Vec::new();
            }
            if !enabled && self.blocked_prefill.take().is_some() {self.handles.pop();}
        }
        Ok(())
    }

    /// Enable concurrent CPU/GPU FP32 projections for blocked prefill.
    /// The M5 Pro path is experimental and must be requested explicitly.
    pub fn set_hybrid_prefill(&mut self, enabled:bool) -> io::Result<()> {
        #[cfg(not(feature="prefill-hybrid"))]
        if enabled {
            return Err(io::Error::new(io::ErrorKind::Unsupported,
                "Hybrid prefill requires the prefill-hybrid Cargo feature"));
        }
        #[cfg(feature="prefill-hybrid")]
        {
            if enabled && !unsafe {lwie_metal_is_m5_pro(self.device.0)} {
                return Err(io::Error::new(io::ErrorKind::Unsupported,"Hybrid prefill requires an M5 Pro"));
            }
            if enabled {self.set_blocked_prefill(true)?;}
            self.hybrid_enabled=enabled;
            if !enabled {
                self.hybrid_dense=Vec::new();
                #[cfg(feature="prefill-fp16")]
                {self.half_prefill=false;}
            }
        }
        Ok(())
    }

    /// Enable explicit M5 Pro prefill with FP16 operands and FP32 accumulation.
    /// The stored model and the steady-state decode path are unchanged.
    pub fn set_fp16_prefill(&mut self,enabled:bool)->io::Result<()> {
        #[cfg(not(feature="prefill-fp16"))]
        if enabled {
            return Err(io::Error::new(io::ErrorKind::Unsupported,"FP16 prefill requires the prefill-fp16 Cargo feature"));
        }
        #[cfg(feature="prefill-fp16")]
        {
            if enabled {
                if !unsafe{lwie_metal_is_m5_pro(self.device.0)} {
                    return Err(io::Error::new(io::ErrorKind::Unsupported,"FP16 prefill requires an M5 Pro"));
                }
                unsafe{self.pipelines.try_enable_half_prefill(self.device.0);}
                if !self.pipelines.supports_half_prefill() {
                    return Err(io::Error::new(io::ErrorKind::Unsupported,"FP16 prefill requires Metal TensorOps"));
                }
                self.set_hybrid_prefill(true)?;
            }
            self.half_prefill=enabled;
        }
        Ok(())
    }

    /// Choose the FP16 prefill's attention for later prompts: today's
    /// per-query kernels or the block products. The strict modes ignore it.
    #[cfg(feature="prefill-fp16")]
    pub fn set_prefill_attention(&mut self,choice:crate::attention_dispatch::PrefillAttention) {
        self.prefill_attention=choice;
    }

    #[cfg(feature = "prefill-blocked")]
    fn allocate_blocked_prefill(&mut self,wide_hybrid:Option<usize>)->io::Result<()> {
        #[cfg(not(feature="prefill-hybrid"))]
        let _=wide_hybrid;
        let current=self.blocked_prefill.as_ref();
        let slot=self.handles.len()-usize::from(current.is_some());
        let wide_rows=unsafe {lwie_metal_is_m5_pro(self.device.0)};
        let base=||crate::prefill::Plan::new(slot,wide_rows);
        let limit=unsafe{lwie_metal_max_buffer(self.device.0)};
        let recommended=unsafe{lwie_metal_working_set(self.device.0)};
        let fits=|next:usize,old:usize,extra:usize| {
            next<=limit && (recommended==0 || self.resident_bytes.checked_add((next+old+extra) as u64)
                .is_some_and(|n|n<=recommended))
        };
        let blocked = |buffer, plan| BlockedPrefill {
            _buffer: buffer, plan,
            #[cfg(feature = "sequences")]
            slot,
            #[cfg(feature = "sequences")]
            first_projection: self.cache_first_projection.then(Default::default),
        };
        #[cfg(feature="prefill-hybrid")]
        if let Some(width)=wide_hybrid.filter(|&w|!current.is_some_and(|b|b.plan.has_wide_hybrid(w))) {
            let plan=base().with_wide_hybrid(width);
            let old=current.map_or(0,|b|b.plan.bytes());
            if fits(plan.bytes(),old,hybrid::WORKSPACE_WORDS*size_of::<f32>()) {
                let raw=unsafe {lwie_metal_shared_buffer(self.device.0,plan.bytes())};
                if let Ok(buffer)=object(raw,"Could not allocate wide prefill scratch") {
                    if current.is_some() {self.handles[slot]=buffer.0;}
                    else {self.handles.push(buffer.0);}
                    self.blocked_prefill=Some(blocked(buffer, plan));
                    return Ok(());
                }
            }
        }
        if current.is_some() {return Ok(());}
        let plan=base();
        if !fits(plan.bytes(),0,0) {
            return Err(io::Error::other("Blocked prefill scratch exceeds the Metal working set"));
        }
        let buffer=object(unsafe{lwie_metal_shared_buffer(self.device.0,plan.bytes())},"Couldn't allocate blocked prefill scratch")?;
        self.handles.push(buffer.0);
        self.blocked_prefill=Some(blocked(buffer, plan));
        Ok(())
    }

    /// The previous synchronous submission has completed before this method
    /// can borrow the model. Inactive KV slots need not be cleared.
    pub fn reset(&mut self) -> io::Result<()> {
        self.poisoned = true;
        for range in self.bindings.reset_ranges() {
            buffer_bytes(&mut self.buffers, range.start, range.byte_len)?.fill(0);
        }
        self.position = 0;
        #[cfg(feature = "sampling")]
        self.stage(&[]);
        self.poisoned = false;
        Ok(())
    }

    /// Process all provided IDs in order, projecting logits only for the last.
    /// This keeps prompt processing and state updates on-device and returns only
    /// the first greedy continuation ID. Pass that ID in a subsequent step.
    pub fn greedy(&mut self, tokens: &[u32]) -> io::Result<u32> { self.consume(tokens, None) }

    /// [`Self::greedy`], handing every position to `head` as well when one
    /// is given: each block of a blocked prefill catches the head's cache up
    /// on its positions, each serial step catches it up on its own, in
    /// order, and the head's pending row ends holding the last position's
    /// final normalized hidden state. The trunk's work is the same.
    fn consume(&mut self, tokens: &[u32], head: Option<&FedHead>) -> io::Result<u32> {
        let end = self.position.checked_add(tokens.len());
        let Some(end) = end.filter(|&end| end <= self.bindings.workspace.capacity()) else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Decode context capacity exceeded"));
        };
        let Some(&last) = tokens.last() else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Expected at least one token"));
        };
        if self.poisoned {
            return Err(io::Error::other("Reset the session after a failed Metal submission"));
        }
        if tokens.iter().any(|&id| u64::from(id) >= VOCABULARY) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Token outside the supported vocabulary"));
        }
        #[cfg(feature = "sampling")]
        self.stage(tokens);

        #[cfg(feature = "prefill-blocked")]
        let use_blocked=self.prefill_enabled && tokens.len()>=crate::prefill::min_prompt();
        #[cfg(feature = "prefill-blocked")]
        if use_blocked {
            #[cfg(feature="prefill-hybrid")]
            let wide_hybrid=if self.hybrid_enabled && tokens.len()>=crate::prefill::MIN_WIDE_HYBRID_PROMPT {
                #[cfg(feature="prefill-fp16")]
                let half=self.half_prefill;
                #[cfg(not(feature="prefill-fp16"))]
                let half=false;
                Some(crate::prefill::hybrid_width(tokens.len(),half)?)
            } else {None};
            #[cfg(not(feature="prefill-hybrid"))]
            let wide_hybrid=None;
            #[cfg(feature="prefill-hybrid")]
            let started=hybrid::host_seconds();
            self.allocate_blocked_prefill(wide_hybrid)?;
            #[cfg(feature = "sequences")]
            if let Some(cache) = self.blocked_prefill.as_mut().and_then(|b| b.first_projection.as_deref_mut()) {
                *cache = Default::default();
            }
            #[cfg(feature="prefill-hybrid")]
            if hybrid::profile_mode().is_some() {
                eprintln!("prefill_host plan_alloc_ms={:.3}",(hybrid::host_seconds()-started)*1e3);
            }
        }
        #[cfg(feature="prefill-hybrid")]
        if use_blocked && self.hybrid_enabled && tokens.len()>=hybrid::MIN_PROMPT {
            self.poisoned=true;
            let started=hybrid::host_seconds();
            let mut dense=std::mem::take(&mut self.hybrid_dense);
            dense.resize(hybrid::WORKSPACE_WORDS,0.);
            if hybrid::profile_mode().is_some() {
                eprintln!("prefill_host dense_ms={:.3}",(hybrid::host_seconds()-started)*1e3);
            }
            let result=hybrid::execute(self,tokens,end,&mut dense,head);
            self.hybrid_dense=dense;
            result?;
            return self.read_selected_token(end);
        }
        // A plain step without a head can be profiled (LWIE_STEP_PROFILE).
        #[cfg(feature="prefill-hybrid")]
        if tokens.len()==1 && head.is_none() {
            if let Some(mode)=hybrid::step_profile_mode() {
                self.poisoned=true;
                hybrid::profile_step(self,end-1,last,mode)?;
                return self.read_selected_token(end);
            }
        }
        // The head's buffers follow the trunk's in the encoder's table.
        let base = self.handles.len();
        let handles = fed_handles(&self.handles, head);
        let command = Pending::begin(&self.queue)?;
        {
            // The buffers match the validated binding plan. All are retained
            // until the synchronous command completes; this is its sole encoder.
            let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &handles)? };
            #[cfg(feature = "prefill-blocked")]
            let consumed=if use_blocked {
                let feed=block_feed(head,base);
                self.blocked_prefill.as_ref().unwrap().plan.encode(
                    &mut encoder,&self.bindings,self.position,tokens,feed.as_ref())?
            } else {0};
            #[cfg(not(feature = "prefill-blocked"))]
            let consumed=0;
            for (offset, &token) in tokens[consumed..].iter().enumerate() {
                let position = self.position + consumed + offset;
                feed_before(&mut encoder, &self.bindings, head, base, position, token)?;
                if position + 1 == end {
                    self.dispatch.encode_greedy(&mut encoder, &self.bindings, position, last)?;
                } else {
                    self.dispatch.encode_token(&mut encoder, &self.bindings, position, token)?;
                }
                feed_after(&mut encoder, &self.bindings, head, base)?;
            }
        }
        self.poisoned = true;
        command.finish()?;
        self.read_selected_token(end)
    }

    fn read_selected_token(&mut self,end:usize)->io::Result<u32> {
        #[cfg(feature = "sampling")]
        if self.sampling().is_some() { return self.read_sampled_token(end); }
        let token = buffer_bytes(&mut self.buffers, self.bindings.workspace.output().token, 4)?;
        let id = u32::from_le_bytes([token[0], token[1], token[2], token[3]]);
        if u64::from(id) >= VOCABULARY {
            return Err(io::Error::other("Metal output had no valid greedy token"));
        }
        self.position = end;
        self.poisoned = false;
        Ok(id)
    }
}

/// The MTP head a prompt's positions can also be handed to. Without `mtp`
/// the type has no value, so every hook below folds away.
#[cfg(feature = "mtp")]
use mtp::MtpHead as FedHead;
#[cfg(not(feature = "mtp"))]
enum FedHead {}

/// The encoder's buffer table: the trunk's, then the fed head's.
/// Borrowed when no head is fed.
fn fed_handles<'a>(trunk: &'a [*const c_void], head: Option<&FedHead>) -> std::borrow::Cow<'a, [*const c_void]> {
    #[cfg(feature = "mtp")]
    if let Some(head) = head {
        return std::borrow::Cow::Owned(trunk.iter().copied().chain(head.buffer_handles()).collect());
    }
    #[cfg(not(feature = "mtp"))]
    let _ = head;
    std::borrow::Cow::Borrowed(trunk)
}

/// What a blocked prefill's blocks hand the head, its buffers at `base`.
#[cfg(feature = "prefill-blocked")]
fn block_feed(head: Option<&FedHead>, base: usize) -> Option<crate::prefill::HeadFeed> {
    #[cfg(feature = "mtp")]
    return head.map(|h| h.prefill_feed(base));
    #[cfg(not(feature = "mtp"))]
    { let _ = base; head.map(|never| match *never {}) }
}

/// Before a serial step consumes `id` at `position`: catch the head's cache
/// up on it from the pending row, the hidden state of the position before.
fn feed_before(e: &mut impl crate::metal::Encoder, b: &Bindings, head: Option<&FedHead>, base: usize,
               position: usize, id: u32) -> io::Result<()> {
    #[cfg(feature = "mtp")]
    if let Some(head) = head {
        #[cfg(test)]
        crate::prefill::FED.with(|f| f.borrow_mut().push((position, 1)));
        head.encode_catch_up(e, b, base, position, &[id], head.pending(base), 0)?;
    }
    #[cfg(not(feature = "mtp"))]
    let _ = (e, b, head, base, position, id);
    Ok(())
}

/// After a serial step: keep its final normalized hidden state in the pending row.
fn feed_after(e: &mut impl crate::metal::Encoder, b: &Bindings, head: Option<&FedHead>, base: usize) -> io::Result<()> {
    #[cfg(feature = "mtp")]
    if let Some(head) = head {
        e.buffer_barrier()?;
        head.encode_keep(e, base, b.workspace.ffn().normalized)?;
    }
    #[cfg(not(feature = "mtp"))]
    let _ = (e, b, head, base);
    Ok(())
}

fn object(raw: *const c_void, message: &'static str) -> io::Result<OwnedMetal> {
    if raw.is_null() { Err(io::Error::other(message)) } else { Ok(OwnedMetal(raw)) }
}

fn buffer_bytes(buffers: &mut [OwnedMetal], where_: Slice, len: usize) -> io::Result<&mut [u8]> {
    let checked = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid shared Metal buffer range");
    let buffer = buffers.get_mut(where_.buffer).ok_or_else(checked)?;
    let raw = unsafe { lwie_metal_buffer_range(buffer.0, where_.byte_offset, len) };
    if raw.is_null() || len > isize::MAX as usize { return Err(checked()); }
    // The Rust borrow prevents another CPU access. Caller is in setup or has
    // synchronously completed the command that wrote these bytes.
    Ok(unsafe { slice::from_raw_parts_mut(raw, len) })
}

struct Pending {
    buffer: OwnedMetal,
    encoder: OwnedMetal,
    ended: bool,
}

impl Pending {
    fn begin(queue: &OwnedMetal) -> io::Result<Self> {
        let mut buffer = OwnedMetal(ptr::null());
        let mut encoder = OwnedMetal(ptr::null());
        if unsafe { lwie_metal_begin(queue.0, &mut buffer.0, &mut encoder.0) } != 0 {
            return Err(io::Error::other("Couldn't begin the Metal command"));
        }
        Ok(Self { buffer, encoder, ended: false })
    }

    fn finish(mut self) -> io::Result<()> {
        self.end();
        let mut error = [0; 1024];
        if unsafe { lwie_metal_submit(self.buffer.0, error.as_mut_ptr(), error.len()) } != 0 {
            return Err(setup_error("Metal command", &error));
        }
        Ok(())
    }

    /// Submit, wait, and return the command's GPU time in seconds.
    #[cfg(all(test, feature = "speculative"))]
    fn finish_timed(mut self) -> io::Result<f64> {
        extern "C" { fn lwie_metal_gpu_seconds(command: *const c_void) -> f64; }
        self.end();
        let mut error = [0; 1024];
        if unsafe { lwie_metal_submit(self.buffer.0, error.as_mut_ptr(), error.len()) } != 0 {
            return Err(setup_error("Metal command", &error));
        }
        Ok(unsafe { lwie_metal_gpu_seconds(self.buffer.0) })
    }

    fn end(&mut self) {
        if !self.ended {
            unsafe { lwie_metal_end(self.encoder.0) };
            self.ended = true;
        }
    }
}

impl Drop for Pending {
    fn drop(&mut self) { self.end(); }
}

#[cfg(all(test, feature = "speculative"))]
#[path = "spec_q8_check.rs"]
mod spec_q8_check;

#[cfg(all(test, feature = "speculative"))]
#[path = "speculate_check.rs"]
mod speculate_check;

#[cfg(all(test, feature = "attention-matrix", feature = "speculative"))]
#[path = "attention_matrix_check.rs"]
mod attention_matrix_check;

#[cfg(all(test, feature = "batch-verify"))]
mod batch_verification {
    use super::*;
    use crate::{agreement::{Accepted, agreement}, batch::{BatchDispatch, BatchScratch, Checkpoints}, decode_workspace::Persistent};
    use std::{env, fs::File, io::BufReader, time::Instant};

    type Snapshot = Vec<Vec<u8>>;

    fn snapshot(model: &mut NativeModel, consumed: usize) -> Snapshot {
        model.bindings.workspace.persistent().iter().flat_map(|p| match *p {
            Persistent::Recurrent { history, state } => [(history.start, history.byte_len),(state.start,state.byte_len)],
            Persistent::Attention { key, value } => {
                let len=consumed*crate::attention_inputs::KV_SLOT_BYTES;
                [(key.start,len),(value.start,len)]
            }
        }).map(|(start,len)| buffer_bytes(&mut model.buffers,start,len).unwrap().to_vec()).collect()
    }

    fn max_diff(a: &[u8], b: &[u8]) -> f32 {
        assert_eq!(a.len(),b.len());
        let mut max=0.0_f32;
        for (i,(a,b)) in a.chunks_exact(4).zip(b.chunks_exact(4)).enumerate() {
            let a=f32::from_le_bytes(a.try_into().unwrap());
            let b=f32::from_le_bytes(b.try_into().unwrap());
            let gap=(a-b).abs();
            assert!(gap <= 2e-5 + a.abs()*2e-5,"float {i}: sequential {a}, batch {b}");
            max=max.max(gap);
        }
        max
    }

    fn run_batch(model: &mut NativeModel, ids: &[u32], anchor: Option<u32>)
        -> (Vec<u32>, Snapshot, Option<Accepted>)
    {
        let s=BatchScratch::new(model.handles.len(),ids.len()).unwrap();
        assert!(s.byte_len <= unsafe { lwie_metal_max_buffer(model.device.0) });
        let mut scratch=vec![object(unsafe {lwie_metal_shared_buffer(model.device.0,s.byte_len)},
            "No verification workspace").unwrap()];
        let mut handles=model.handles.clone();
        handles.push(scratch[0].0);
        let checkpoints=anchor.map(|_| {
            let checkpoints=Checkpoints::new(handles.len(),ids.len()).unwrap();
            assert!(checkpoints.byte_len()<=unsafe{lwie_metal_max_buffer(model.device.0)});
            scratch.push(object(unsafe {
                lwie_metal_shared_buffer(model.device.0,checkpoints.byte_len())
            },"No checkpoint workspace").unwrap());
            handles.push(scratch[1].0);
            checkpoints
        });
        let command=Pending::begin(&model.queue).unwrap();
        let mut encoder=unsafe {MetalEncoder::new(command.encoder.0,&model.pipelines,&handles).unwrap()};
        BatchDispatch::new(model.bindings.workspace.capacity(),1e-6).unwrap()
            .encode(&mut encoder,&model.bindings,&s,model.position,ids,checkpoints.as_ref()).unwrap();
        command.finish().unwrap();


        let local=|v:Slice| Slice {buffer:0,..v};
        let tokens: Vec<u32>=(0..ids.len()).map(|i| {
            let bytes=buffer_bytes(&mut scratch,local(s.token(i)),4).unwrap();
            u32::from_le_bytes(bytes.try_into().unwrap())
        }).collect();
        let verdict=anchor.map(|anchor| { assert_eq!(ids[0],anchor); agreement(ids,&tokens).unwrap() });
        if let Some(v)=&verdict {
            if v.keep < ids.len() {
                let restore=Pending::begin(&model.queue).unwrap();
                let mut e=unsafe {MetalEncoder::new(restore.encoder.0,&model.pipelines,&handles).unwrap()};
                checkpoints.as_ref().unwrap().restore(&mut e,&model.bindings,v.keep).unwrap();
                restore.finish().unwrap();
            }
        }
        model.position+=verdict.as_ref().map_or(ids.len(),|v| v.keep);
        let logits=(0..if anchor.is_some() {0} else {ids.len()}).map(|i| {
            buffer_bytes(&mut scratch,local(s.logits(i)),VOCABULARY as usize*4).unwrap().to_vec()
        }).collect();
        (tokens,logits,verdict)
    }

    #[test]
    #[ignore = "loads the full model and runs GPU verification; requires exclusive inference access"]
    fn known_positions_match_sequential_logits_and_state() {
        let file=File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let len=file.metadata().unwrap().len();
        let mut model=NativeModel::load(BufReader::new(file),len,32).unwrap();
        let prompt=[1642,632,32779,401,1147,855,6245,11,401,185523,12371,874,220];
        let candidates=[88557,175891,71349,11,874,6185,40437,27801];
        for n in [2,4,8] {
            model.reset().unwrap();
            assert_eq!(model.greedy(&prompt).unwrap(),88557);
            let mut ids=Vec::new();
            let mut scores=Vec::new();
            let start=Instant::now();
            for &id in &candidates[..n] {
                ids.push(model.greedy(&[id]).unwrap());
                scores.push(buffer_bytes(&mut model.buffers,model.bindings.workspace.output().logits,
                    VOCABULARY as usize*4).unwrap().to_vec());
            }
            let seq_time=start.elapsed();
            let before=snapshot(&mut model,prompt.len()+n);
            let seq_next=model.greedy(&[ids[n-1]]).unwrap();

            model.reset().unwrap();
            assert_eq!(model.greedy(&prompt).unwrap(),88557);
            let start=Instant::now();
            let (batch, batch_scores,_)=run_batch(&mut model,&candidates[..n],None);
            let batch_time=start.elapsed();
            let after=snapshot(&mut model,prompt.len()+n);
            assert_eq!(ids,batch);
            let logit_gap=scores.iter().zip(&batch_scores).map(|(a,b)|max_diff(a,b))
                .fold(0.0,f32::max);
            let state_gap=before.iter().zip(&after).map(|(a,b)|max_diff(a,b)).fold(0.0,f32::max);
            let next=model.greedy(&[batch[n-1]]).unwrap();
            assert_eq!(next,seq_next);
            println!("batch={n} matched_ids={batch:?} max_logit_delta={logit_gap:.8} max_state_delta={state_gap:.8} next={next} seq_diagnostic_ms={:.2} batch_diagnostic_ms={:.2}",
                seq_time.as_secs_f64()*1000.0,batch_time.as_secs_f64()*1000.0);
        }
    }
    #[test]
    #[ignore = "loads the full model and runs GPU rollback; requires exclusive inference access"]
    fn rejected_candidate_does_not_change_the_accepted_state() {
        let file=File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let len=file.metadata().unwrap().len();
        let mut model=NativeModel::load(BufReader::new(file),len,32).unwrap();
        let prompt=[1642,632,32779,401,1147,855,6245,11,401,185523,12371,874,220];
        let known=[88557,175891,71349,11];
        for keep in 1..=4 {
            model.reset().unwrap();
            assert_eq!(model.greedy(&prompt).unwrap(),known[0]);
            let mut next=known[0];
            for &id in &known[..keep] {
                assert_eq!(next,id);
                next=model.greedy(&[id]).unwrap();
            }
            let expected=snapshot(&mut model,prompt.len()+keep);
            let after_correction=model.greedy(&[next]).unwrap();
            let expected_later=snapshot(&mut model,prompt.len()+keep+1);

            model.reset().unwrap();
            assert_eq!(model.greedy(&prompt).unwrap(),known[0]);
            let mut guesses=known;
            if keep<4 { guesses[keep]=220; }
            let (_,_,verdict)=run_batch(&mut model,&guesses,Some(known[0]));
            let verdict=verdict.unwrap();
            assert_eq!(verdict,Accepted{keep,next});
            assert_eq!(model.position,prompt.len()+keep);
            let actual=snapshot(&mut model,prompt.len()+keep);
            let max=expected.iter().zip(&actual).map(|(a,b)|max_diff(a,b)).fold(0.,f32::max);
            assert_eq!(model.greedy(&[verdict.next]).unwrap(),after_correction);
            let later=snapshot(&mut model,prompt.len()+keep+1);
            let later_max=expected_later.iter().zip(&later).map(|(a,b)|max_diff(a,b)).fold(0.,f32::max);
            println!("keep={keep} verified_next={next} after_correction={after_correction} max_state_delta={max} max_later_delta={later_max}");
        }
    }

    /// A fast local lookup only: no extra model, no access to future output.
    /// Search longest recent suffix whose earlier occurrence has three followers.
    fn lookup(history: &[u32], anchor: u32) -> Option<[u32;4]> {
        for len in (2..=6.min(history.len()+1)).rev() {
            if history.len()<len+3 { continue; }
            let suffix=&history[history.len()+1-len..];
            for index in (0..=history.len()-len-3).rev() {
                if history[index..index+len-1]==*suffix && history[index+len-1]==anchor {
                    return Some([anchor,history[index+len],history[index+len+1],history[index+len+2]]);
                }
            }
        }
        None
    }

    struct ResidentTrial {
        scratch: BatchScratch,
        checkpoint: Checkpoints,
        handles: Vec<*const c_void>,
        buffers: Vec<OwnedMetal>,
        dispatch: BatchDispatch,
    }

    impl ResidentTrial {
        fn new(model: &NativeModel, n:usize) -> Self {
            let scratch=BatchScratch::new(model.handles.len(),n).unwrap();
            let checkpoint=Checkpoints::new(model.handles.len()+1,n).unwrap();
            let mut handles=model.handles.clone();
            let mut buffers=Vec::new();
            for len in [scratch.byte_len,checkpoint.byte_len()] {
                assert!(len<=unsafe{lwie_metal_max_buffer(model.device.0)});
                let buffer=object(unsafe{lwie_metal_shared_buffer(model.device.0,len)},"No resident trial buffer").unwrap();
                handles.push(buffer.0);
                buffers.push(buffer);
            }
            let dispatch=BatchDispatch::new(model.bindings.workspace.capacity(),1e-6).unwrap();
            Self{scratch,checkpoint,handles,buffers,dispatch}
        }

        fn verify(&mut self, model:&mut NativeModel, ids:&[u32]) -> Accepted {
            let command=Pending::begin(&model.queue).unwrap();
            let mut e=unsafe{MetalEncoder::new(command.encoder.0,&model.pipelines,&self.handles).unwrap()};
            self.dispatch.encode(&mut e,&model.bindings,&self.scratch,model.position,ids,Some(&self.checkpoint)).unwrap();
            command.finish().unwrap();
            let mut out=vec![0;ids.len()];
            for (i,dest) in out.iter_mut().enumerate() {
                let v=self.scratch.token(i);
                let bytes=buffer_bytes(&mut self.buffers,Slice{buffer:0,..v},4).unwrap();
                *dest=u32::from_le_bytes(bytes.try_into().unwrap());
            }
            let verdict=agreement(ids,&out).unwrap();
            if verdict.keep<4 {
                let restore=Pending::begin(&model.queue).unwrap();
                let mut e=unsafe{MetalEncoder::new(restore.encoder.0,&model.pipelines,&self.handles).unwrap()};
                self.checkpoint.restore(&mut e,&model.bindings,verdict.keep).unwrap();
                restore.finish().unwrap();
            }
            model.position+=verdict.keep;
            verdict
        }
    }

    #[test]
    #[ignore = "loads the full model; diagnostic for acceptance and generation throughput"]
    fn measure_accepted_quijote_tokens_against_sequential() {
        let file=File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let len=file.metadata().unwrap().len();
        let mut model=NativeModel::load(BufReader::new(file),len,128).unwrap();
        let prompt=[1642,632,32779,401,1147,855,6245,11,401,185523,12371,874,220];
        let first=model.greedy(&prompt).unwrap();
        let mut reference=vec![first];
        let begin=Instant::now();
        for _ in 1..100 { reference.push(model.greedy(&[reference[reference.len()-1]]).unwrap()); }
        let base=begin.elapsed().as_secs_f64();
        println!("sequential: generated=100 decode_ms={:.2} tok_s={:.2}",base*1000.,99./base);
        for (mode,n) in [("oracle_4",4),("oracle_8",8),("real_lookup",4)] {
            let mut trial=ResidentTrial::new(&model,n);
            model.reset().unwrap();
            let mut next=model.greedy(&prompt).unwrap();
            let mut emitted=Vec::new();
            let mut history=prompt.to_vec();
            let (mut batches,mut guesses,mut accepted,mut restores)=(0,0,0,0);
            let start=Instant::now();
            while emitted.len()<100 {
                let remaining=100-emitted.len();
                if remaining==1 {emitted.push(next);break;}
                let candidates = if remaining <= n {None} else if mode.starts_with("oracle") {
                    // Ideal-candidate control. The real proposer never sees this.
                    Some(reference[emitted.len()..emitted.len()+n].to_vec())
                } else {lookup(&history,next).map(|ids| ids.to_vec())};
                if let Some(ids)=candidates {
                    assert_eq!(ids[0],next);
                    let verdict=trial.verify(&mut model,&ids);
                    batches+=1; guesses+=n-1; accepted+=verdict.keep-1;
                    restores+=usize::from(verdict.keep<n);
                    emitted.extend_from_slice(&ids[..verdict.keep]);
                    history.extend_from_slice(&ids[..verdict.keep]);
                    next=verdict.next;
                } else {
                    emitted.push(next);
                    history.push(next);
                    next=model.greedy(&[next]).unwrap();
                }
            }
            let sec=start.elapsed().as_secs_f64();
            assert_eq!(reference,emitted);
            println!("{mode}: generated=100 batches={batches} guessed={guesses} accepted={accepted} restores={restores} decode_ms={:.2} tok_s={:.2}",
                sec*1000.,99./sec);
        }
    }

}

#[cfg(all(test, feature = "kv-shared"))]
mod kv_sharing_verification {
    use super::*;
    use std::{env, fs::File, io::BufReader, time::Instant};

    #[test]
    #[ignore = "loads OmniCoder and measures Metal decodes; requires exclusive inference access"]
    fn repeated_decode_from_the_same_prefix_matches_in_all_modes() {
        let file = File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size = file.metadata().unwrap().len();
        let mut model = NativeModel::load(BufReader::new(file), size, 2112).unwrap();
        let seed = [1642, 632, 32779, 401, 1147, 855, 6245, 11, 401, 185523, 12371, 874, 220];
        let prompt: Vec<u32> = seed.into_iter().cycle().take(2048).collect();
        let ranges: Vec<_> = model.bindings.reset_ranges().collect();
        for prefix in [512, 1900, 2048] {
            model.set_kv_sharing(KvSharing::Off).unwrap();
            let consumed = model.position;
            let first = model.greedy(&prompt[consumed..prefix]).unwrap();
            let backup: Vec<_> = ranges.iter().map(|r| {
                buffer_bytes(&mut model.buffers, r.start, r.byte_len).unwrap().to_vec()
            }).collect();
            // The prefix KV slots are never written by the replay; the next
            // write overwrites the first stale suffix slot before reading it.
            let restore = |model: &mut NativeModel| {
                for (r, saved) in ranges.iter().zip(&backup) {
                    buffer_bytes(&mut model.buffers, r.start, r.byte_len).unwrap().copy_from_slice(saved);
                }
                model.position = prefix;
            };
            let candidate = if prefix == 2048 { KvSharing::auto() } else { KvSharing::Always };
            let mut control = None;
            let mut rates = [Vec::new(), Vec::new()];
            for trial in 0..5 {
                for offset in 0..2 {
                    let i = (trial + offset) % 2;
                    restore(&mut model);
                    model.set_kv_sharing(if i == 0 { KvSharing::Off } else { candidate }).unwrap();
                    let mut ids = Vec::with_capacity(48);
                    let mut id = first;
                    let start = Instant::now();
                    for _ in 0..48 {
                        id = model.greedy(&[id]).unwrap();
                        ids.push(id);
                    }
                    rates[i].push(48.0 / start.elapsed().as_secs_f64());
                    if let Some(previous) = &control { assert_eq!(previous, &ids); }
                    else { control = Some(ids); }
                }
            }
            restore(&mut model);
            for rate in &mut rates { rate.sort_by(f64::total_cmp); }
            println!("KV_AB prefix={prefix} candidate={candidate:?} off={:?} test={:?} median_off={:.4} median_test={:.4}",
                rates[0], rates[1], rates[0][2], rates[1][2]);
        }
    }
}

#[cfg(all(test, feature = "kv-shared"))]
mod decode_noise {
    use super::*;
    use std::{env, fs::{self, File}, io::BufReader, time::Instant};

    #[test]
    #[ignore = "loads OmniCoder and measures A/A Metal decode; requires exclusive inference access"]
    fn measure_paired_decode_noise() {
        let path = env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0");
        let fixture = fs::read_to_string(env::var_os("LWIE_TEST_LONG_IDS")
            .expect("point at the verified 3,000-ID comparison prompt")).unwrap();
        let long: Vec<u32> = fixture.trim().trim_start_matches('[').trim_end_matches(']')
            .split(',').map(|s| s.trim().parse().unwrap()).collect();
        assert_eq!(long.len(), 3000);
        let short = [1642, 632, 32779, 401, 1147, 855, 6245, 11, 401, 185523, 12371, 874, 220];
        let f = File::open(path).unwrap();
        let size = f.metadata().unwrap().len();
        let mut model = NativeModel::load(BufReader::new(f), size, 3099).unwrap();
        let ranges: Vec<_> = model.bindings.reset_ranges().collect();

        for prompt in [&short[..], &long[..]] {
            model.reset().unwrap();
            model.set_kv_sharing(KvSharing::auto()).unwrap();
            let first = model.greedy(prompt).unwrap();
            let state: Vec<_> = ranges.iter().map(|r| {
                buffer_bytes(&mut model.buffers, r.start, r.byte_len).unwrap().to_vec()
            }).collect();
            let restore = |model: &mut NativeModel| {
                for (r, saved) in ranges.iter().zip(&state) {
                    buffer_bytes(&mut model.buffers, r.start, r.byte_len).unwrap().copy_from_slice(saved);
                }
                // Prefix KV slots are never written by the replay; each suffix
                // slot is overwritten before it is read again.
                model.position = prompt.len();
            };
            let mut reference = None;
            let mut run = |model: &mut NativeModel| {
                restore(model);
                let mut ids = Vec::with_capacity(100);
                ids.push(first);
                let start = Instant::now();
                for i in 0..99 {
                    ids.push(model.greedy(&[ids[i]]).unwrap());
                }
                let rate = 99.0 / start.elapsed().as_secs_f64();
                if let Some(expected) = &reference {
                    assert_eq!(&ids, expected);
                } else {
                    reference = Some(ids);
                }
                rate
            };
            let _warm = run(&mut model);
            for pair in 0..7 {
                let first = run(&mut model);
                let second = run(&mut model);
                let (a,b) = if pair % 2 == 0 { (first,second) } else { (second,first) };
                println!("NOISE context={} pair={} A={a:.6} B={b:.6}",prompt.len(), pair + 1);
            }
        }
    }
}


#[cfg(all(test, feature = "prefill-blocked", any(not(feature = "vocab-prune"), feature = "batch-verify")))]
mod blocked_prefill_checks {
    use super::*;
    use std::{env,fs::File,io::BufReader};
    #[cfg(feature="prefill-hybrid")]
    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU; run alone"]
    fn hybrid_preserves_live_state_and_logits() {
        use crate::decode_workspace::Persistent;
        let file=File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size=file.metadata().unwrap().len();
        let mut reader=BufReader::new(file);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let python=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(),3000);
        let mut model=NativeModel::load(reader,size,3000).unwrap();
        model.set_blocked_prefill(true).unwrap();
        let snapshot=|m:&mut NativeModel,n| {
            let mut blobs=m.bindings.workspace.persistent().iter().flat_map(|p|match *p {
                Persistent::Recurrent{history,state}=>[(history.start,history.byte_len),(state.start,state.byte_len)],
                Persistent::Attention{key,value}=>[(key.start,n*crate::attention_inputs::KV_SLOT_BYTES),(value.start,n*crate::attention_inputs::KV_SLOT_BYTES)]
            }).map(|(start,len)|buffer_bytes(&mut m.buffers,start,len).unwrap().to_vec()).collect::<Vec<_>>();
            blobs.push(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().to_vec());
            blobs
        };
        for n in [257,385,509,513,1024,1025,1535,2049,3000] {
            model.set_hybrid_prefill(false).unwrap();
            model.reset().unwrap();
            let expected=model.greedy(&python[..n]).unwrap();
            let state=snapshot(&mut model,n);
            model.set_hybrid_prefill(true).unwrap();
            model.reset().unwrap();
            let got=model.greedy(&python[..n]).unwrap();
            let after=snapshot(&mut model,n);
            assert_eq!(expected,got);
            assert!(state==after,"case {n} changed the state, K/V cache or logits");
            println!("HYBRID_EXACT n={n}: exact live state and logits, first={got}");
        }
        model.set_hybrid_prefill(false).unwrap();
    }

    #[cfg(feature="prefill-hybrid")]
    #[cfg(feature="prefill-hybrid")]
    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU; run alone"]
    fn interleave_preserves_live_state_and_logits() {
        use crate::decode_workspace::Persistent;
        let file=File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size=file.metadata().unwrap().len();
        let mut reader=BufReader::new(file);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let python=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(),3000);
        let mut model=NativeModel::load(reader,size,3000).unwrap();
        model.set_blocked_prefill(true).unwrap();
        let snapshot=|m:&mut NativeModel,n| {
            let mut blobs=m.bindings.workspace.persistent().iter().flat_map(|p|match *p {
                Persistent::Recurrent{history,state}=>[(history.start,history.byte_len),(state.start,state.byte_len)],
                Persistent::Attention{key,value}=>[(key.start,n*crate::attention_inputs::KV_SLOT_BYTES),(value.start,n*crate::attention_inputs::KV_SLOT_BYTES)]
            }).map(|(start,len)|buffer_bytes(&mut m.buffers,start,len).unwrap().to_vec()).collect::<Vec<_>>();
            blobs.push(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().to_vec());
            blobs
        };
        for n in [385,1025,3000] {
            model.set_hybrid_prefill(true).unwrap();
            env::set_var("LWIE_TEST_ROW_MAJOR_PACK","1");
            model.reset().unwrap();
            let expected=model.greedy(&python[..n]).unwrap();
            let state=snapshot(&mut model,n);
            env::remove_var("LWIE_TEST_ROW_MAJOR_PACK");
            model.reset().unwrap();
            let got=model.greedy(&python[..n]).unwrap();
            let after=snapshot(&mut model,n);
            assert_eq!(expected,got);
            assert!(state==after,"case {n} changed the state, K/V cache or logits");
            println!("INTERLEAVE_EXACT n={n}: exact live state and logits, first={got}");
        }
        model.set_hybrid_prefill(false).unwrap();
    }

    #[cfg(feature="prefill-hybrid")]
    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU; run alone"]
    fn parallel_cblas_matches_live_state_and_logits() {
        use crate::decode_workspace::Persistent;
        let file=File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size=file.metadata().unwrap().len();
        let mut reader=BufReader::new(file);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let python=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(),3000);
        let python=python.repeat(2);
        let mut model=NativeModel::load(reader,size,6008).unwrap();
        model.set_blocked_prefill(true).unwrap();
        let snapshot=|m:&mut NativeModel,n| {
            let mut blobs=m.bindings.workspace.persistent().iter().flat_map(|p|match *p {
                Persistent::Recurrent{history,state}=>[(history.start,history.byte_len),(state.start,state.byte_len)],
                Persistent::Attention{key,value}=>[(key.start,n*crate::attention_inputs::KV_SLOT_BYTES),(value.start,n*crate::attention_inputs::KV_SLOT_BYTES)]
            }).map(|(start,len)|buffer_bytes(&mut m.buffers,start,len).unwrap().to_vec()).collect::<Vec<_>>();
            blobs.push(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().to_vec());
            blobs
        };
        let next_cache_slots=|m:&NativeModel,pos:usize| {
            m.bindings.workspace.persistent().iter().filter_map(|p|match *p {
                Persistent::Attention{key,value}=>Some([key,value]),
                _=>None,
            }).flatten().map(|r|Slice{
                byte_offset:r.start.byte_offset+pos*crate::attention_inputs::KV_SLOT_BYTES,
                ..r.start
            }).collect::<Vec<_>>()
        };
        for (offset,n) in [(0,385),(0,1025),(0,3000),(0,6000),(17,1024),(17,1025),(63,1985),(257,3000)] {
            let end=offset+n;
            let slots=next_cache_slots(&model,end);
            assert!(!slots.is_empty());
            model.set_hybrid_prefill(true).unwrap();
            let mut arm=|parallel:bool| {
                model.reset().unwrap();
                // Both arms build the identical unoptimized prefix. We
                // compare only the projection split for the following block.
                env::set_var("LWIE_TEST_SERIAL_HYBRID_BLAS","1");
                if offset!=0 {model.greedy(&python[..offset]).unwrap();}
                if parallel {env::remove_var("LWIE_TEST_SERIAL_HYBRID_BLAS");}
                for &slot in &slots {
                    buffer_bytes(&mut model.buffers,slot,crate::attention_inputs::KV_SLOT_BYTES)
                        .unwrap().fill(0xa7);
                }
                let first=model.greedy(&python[offset..end]).unwrap();
                for &slot in &slots {
                    assert!(buffer_bytes(&mut model.buffers,slot,crate::attention_inputs::KV_SLOT_BYTES)
                        .unwrap().iter().all(|&b|b==0xa7),"offset {offset}, {n} IDs wrote past the live cache");
                }
                let state=snapshot(&mut model,end);
                let next=model.greedy(&[first]).unwrap();
                env::remove_var("LWIE_TEST_SERIAL_HYBRID_BLAS");
                (first,next,state)
            };
            let (expected,expected_next,state)=arm(false);
            let (got,next,after)=arm(true);
            assert_eq!(expected,got);
            assert_eq!(expected_next,next);
            assert!(state==after,"case {n} at offset {offset} changed the state, K/V cache or logits");
            println!("BLAS_WORKERS_BITWISE n={n} offset={offset} first={got}");
        }
        model.set_hybrid_prefill(false).unwrap();
    }

    #[cfg(feature="prefill-fp16")]
    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU; run alone"]
    fn delta_two_preserves_live_state_and_logits() {
        use crate::decode_workspace::Persistent;
        let file=File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size=file.metadata().unwrap().len();
        let mut reader=BufReader::new(file);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let python=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(),3000);
        let python=python.repeat(2);
        let mut model=NativeModel::load(reader,size,6004).unwrap();
        model.set_blocked_prefill(true).unwrap();
        let snapshot=|m:&mut NativeModel,n| {
            let mut blobs=m.bindings.workspace.persistent().iter().flat_map(|p|match *p {
                Persistent::Recurrent{history,state}=>[(history.start,history.byte_len),(state.start,state.byte_len)],
                Persistent::Attention{key,value}=>[(key.start,n*crate::attention_inputs::KV_SLOT_BYTES),(value.start,n*crate::attention_inputs::KV_SLOT_BYTES)]
            }).map(|(start,len)|buffer_bytes(&mut m.buffers,start,len).unwrap().to_vec()).collect::<Vec<_>>();
            blobs.push(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().to_vec());
            blobs
        };
        model.set_fp16_prefill(true).unwrap();
        for (offset,n) in [(0,385),(17,1042),(0,3000),(0,6000)] {
            env::set_var("LWIE_TEST_SINGLE_DELTA_ROW","1");
            model.reset().unwrap();
            if offset>0 {model.greedy(&python[..offset]).unwrap();}
            let expected=model.greedy(&python[offset..n]).unwrap();
            let state=snapshot(&mut model,n);
            let next=model.greedy(&[expected]).unwrap();
            env::remove_var("LWIE_TEST_SINGLE_DELTA_ROW");
            model.reset().unwrap();
            if offset>0 {model.greedy(&python[..offset]).unwrap();}
            let got=model.greedy(&python[offset..n]).unwrap();
            let after=snapshot(&mut model,n);
            assert_eq!(expected,got);
            assert!(state==after,"case {n} changed the state, K/V cache or logits");
            assert_eq!(next,model.greedy(&[got]).unwrap());
            println!("DELTA_TWO_EXACT n={n} offset={offset}: exact live state and logits, first={got}");
        }
        env::remove_var("LWIE_TEST_SINGLE_DELTA_ROW");
    }

    #[cfg(feature="prefill-hybrid")]
    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU; run alone"]
    fn paired_attn_preserves_live_state_and_logits() {
        use crate::decode_workspace::Persistent;
        let file=File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size=file.metadata().unwrap().len();
        let mut reader=BufReader::new(file);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let python=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(),3000);
        let python=python.repeat(2);
        let mut model=NativeModel::load(reader,size,6004).unwrap();
        model.set_blocked_prefill(true).unwrap();
        let snapshot=|m:&mut NativeModel,n| {
            let mut blobs=m.bindings.workspace.persistent().iter().flat_map(|p|match *p {
                Persistent::Recurrent{history,state}=>[(history.start,history.byte_len),(state.start,state.byte_len)],
                Persistent::Attention{key,value}=>[(key.start,n*crate::attention_inputs::KV_SLOT_BYTES),(value.start,n*crate::attention_inputs::KV_SLOT_BYTES)]
            }).map(|(start,len)|buffer_bytes(&mut m.buffers,start,len).unwrap().to_vec()).collect::<Vec<_>>();
            blobs.push(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().to_vec());
            blobs
        };
        model.set_hybrid_prefill(true).unwrap();
        for n in [513,1025,3000,6000] {
            env::set_var("LWIE_TEST_SINGLE_PREFILL_ATTENTION","1");
            model.reset().unwrap();
            let expected=model.greedy(&python[..n]).unwrap();
            let state=snapshot(&mut model,n);
            let next=model.greedy(&[expected]).unwrap();
            env::remove_var("LWIE_TEST_SINGLE_PREFILL_ATTENTION");
            model.reset().unwrap();
            let got=model.greedy(&python[..n]).unwrap();
            let after=snapshot(&mut model,n);
            assert_eq!(expected,got);
            assert!(state==after,"case {n} changed the state, K/V cache or logits");
            assert_eq!(next,model.greedy(&[got]).unwrap());
            println!("PAIR_EXACT n={n}: exact live state and logits, first={got}");
        }
        env::remove_var("LWIE_TEST_SINGLE_PREFILL_ATTENTION");
    }

    #[cfg(feature="prefill-hybrid")]
    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU; run alone"]
    fn padded_tail_preserves_live_state() {
        use crate::decode_workspace::Persistent;

        let file = File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size = file.metadata().unwrap().len();
        let mut reader = BufReader::new(file);
        let tokenizer = crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader, size).unwrap()).unwrap();
        let python = crate::text::encode(&tokenizer, include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        let quijote = crate::text::encode(&tokenizer, "En un lugar de la mancha, de cuyo nombre no ").unwrap();
        let unicode = crate::text::encode(&tokenizer, "¡Qué alegría! 12 🐋. La investigación continúa: café, pingüino, 日本語, ‘merges’ y ñ.\n").unwrap();
        let mut model = NativeModel::load(reader, size, 3020).unwrap();
        model.set_blocked_prefill(true).unwrap();
        model.set_hybrid_prefill(true).unwrap();

        // Copy both live entries and the one following entry; padding may not touch the next cache slot.
        let snapshot = |m:&mut NativeModel, n| {
            let mut blobs = m.bindings.workspace.persistent().iter().flat_map(|p| match *p {
                Persistent::Recurrent {history,state} => [(history.start,history.byte_len),(state.start,state.byte_len)],
                Persistent::Attention {key,value} => [(key.start,(n+1)*crate::attention_inputs::KV_SLOT_BYTES),
                    (value.start,(n+1)*crate::attention_inputs::KV_SLOT_BYTES)]
            }).map(|(start,len)| buffer_bytes(&mut m.buffers,start,len).unwrap().to_vec()).collect::<Vec<_>>();
            blobs.push(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().to_vec());
            blobs
        };
        for (name, ids, offset) in [
            ("code-16",&python[..16],0),("code-17",&python[..17],0),("code-25",&python[..25],0),
            ("code-31",&python[..31],0),("code-32",&python[..32],0),("code-57",&python[..57],0),("code-529",&python[..529],0),
            ("quijote",quijote.as_slice(),0),("unicode",unicode.as_slice(),0),
            ("nonzero-start",&python[..46],17),("code-3000",&python[..3000],0),
        ] {
            let mut run = |padded| {
                env::set_var("LWIE_TEST_LEGACY_PREFILL_TAIL","1");
                model.reset().unwrap();
                for layer in model.bindings.workspace.persistent() {
                    if let Persistent::Attention {key,value} = *layer {
                        let slot = crate::attention_inputs::KV_SLOT_BYTES;
                        for range in [key,value] {
                            let start = Slice { byte_offset: range.start.byte_offset+ids.len()*slot, ..range.start };
                            buffer_bytes(&mut model.buffers, start, slot).unwrap().fill(0x5a);
                        }
                    }
                }
                if offset > 0 { model.greedy(&ids[..offset]).unwrap(); }
                if padded { env::remove_var("LWIE_TEST_LEGACY_PREFILL_TAIL"); }
                let first = model.greedy(&ids[offset..]).unwrap();
                let snap = snapshot(&mut model, ids.len());
                let mut out = vec![first];
                for i in 0..4 { out.push(model.greedy(&[out[i]]).unwrap()); }
                env::remove_var("LWIE_TEST_LEGACY_PREFILL_TAIL");
                (snap, out)
            };
            let (before, ids_a) = run(false);
            let (after, ids_b) = run(true);
            let count = before.len()-1;
            for (i,(a,b)) in before[..count].iter().zip(&after[..count]).enumerate() {
                if matches!(model.bindings.workspace.persistent()[i/2], Persistent::Attention{..}) {
                    let slot = crate::attention_inputs::KV_SLOT_BYTES;
                    assert!(a[a.len()-slot..].iter().chain(&b[b.len()-slot..]).all(|&x| x == 0x5a),
                        "{name}: a kernel wrote to the next cache slot");
                }
            }
            let mut max = 0f32;
            for (a,b) in before[count].chunks_exact(4).zip(after[count].chunks_exact(4)) {
                let d = (f32::from_le_bytes(a.try_into().unwrap())-f32::from_le_bytes(b.try_into().unwrap())).abs();
                assert!(d.is_finite(),"{name}: nonfinite logit delta");
                max=max.max(d);
            }
            println!("PAD_EXACT_GREEDY {name} n={} offset={offset} ids={ids_b:?} max_logit_delta={max:.8}",ids.len());
            assert_eq!(ids_a, ids_b, "{name}");
            assert!(max < 0.05, "{name}: max logit delta {max}");
        }
    }

    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU"]
    fn blocked_prefill_preserves_greedy_tokens_at_boundaries_and_continuation() {
        let path=env::var_os("LWIE_TEST_GGUF").unwrap();
        let file=File::open(path).unwrap();
        let size=file.metadata().unwrap().len();
        let mut reader=BufReader::new(file);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let quijote=crate::text::encode(&tokenizer,"En un lugar de la mancha, de cuyo nombre no ").unwrap();
        let unicode=crate::text::encode(&tokenizer,"¡Qué alegría! 12 🐋. La investigación continúa: café, pingüino, 日本語, ‘merges’ y ñ.\n").unwrap();
        let source=(0..60).map(|i|format!("Registro {i:03}. La fila número {i} dice: café 🐋, precio €{i}.42. ¿Qué significa en español? 日本語: 速度と精度。\n")).collect::<String>();
        let text=crate::text::encode(&tokenizer,&source).unwrap();
        let python=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(),3000);
        let mut model=NativeModel::load(reader,size,1200).unwrap();
        let base_handles=model.handles.len();
        let eval=|m:&mut NativeModel, first:u32| {
            let logits=buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap().chunks_exact(4)
                .map(|b|f32::from_le_bytes(b.try_into().unwrap())).collect::<Vec<_>>();
            let mut ids=vec![first];
            for i in 0..8 {ids.push(m.greedy(&[ids[i]]).unwrap());}
            (logits,ids)
        };
        let cases=[
            ("quijote",quijote.as_slice(),0),("unicode",unicode.as_slice(),0),
            ("code-31",&python[..31],0),("code-32",&python[..32],0),("code-33",&python[..33],0),
            ("text-63",&text[..63],0),("text-64",&text[..64],0),("text-65",&text[..65],0),
            ("code-511",&python[..511],0),("text-512",&text[..512],0),("code-513",&python[..513],0),
            ("text-continued",&text[..296],17),("code-continued",&python[..587],27),
        ];
        let mut differences=0;
        for (name,ids,offset) in cases {
            model.set_blocked_prefill(false).unwrap();
            assert_eq!(model.handles.len(),base_handles);
            model.reset().unwrap();
            if offset>0 {model.greedy(&ids[..offset]).unwrap();}
            let expected=model.greedy(&ids[offset..]).unwrap();
            let (a,expected)=eval(&mut model,expected);
            model.reset().unwrap();
            if offset>0 {model.greedy(&ids[..offset]).unwrap();}
            model.set_blocked_prefill(true).unwrap();
            assert_eq!(model.handles.len(),base_handles);
            let first=model.greedy(&ids[offset..]).unwrap();
            assert_eq!(model.handles.len(),base_handles+usize::from(ids.len()-offset>=crate::prefill::MIN_PROMPT));
            let (b,got)=eval(&mut model,first);
            let mut max=0f32;let mut rms=0f64;
            for (&a,&b) in a.iter().zip(&b) {let d=(a-b).abs(); assert!(d.is_finite()); max=max.max(d);rms+=f64::from(d).powi(2);}
            rms=(rms/a.len() as f64).sqrt();
            let best=a[expected[0] as usize];
            let next=a.iter().enumerate().filter(|(i,_)|*i!=expected[0] as usize).map(|(_,x)|*x).fold(f32::NEG_INFINITY,f32::max);
            let same=got==expected;
            differences+=usize::from(!same);
            println!("CORPUS {name} n={} offset={offset} serial={expected:?} batch={got:?} same={same} max_logit_delta={max:.8} rms={rms:.8} serial_top_gap={:.8}",ids.len(),best-next);
        }
        assert_eq!(differences,0);
        model.set_blocked_prefill(false).unwrap();
        assert_eq!(model.handles.len(),base_handles);
    }

}

#[cfg(all(test, feature="prefill-fp16", not(feature="vocab-prune")))]
mod fp16_prefill_checks {
    use super::*;
    use std::{env,fs::File,io::BufReader};

    #[test]
    #[ignore="loads the 9B model and requires exclusive GPU access"]
    fn prefill_fp16_is_opt_in_and_preserves_fixture_first_ids() {
        let f=File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size=f.metadata().unwrap().len();
        let mut reader=BufReader::new(f);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let ids=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(ids.len(),3000);
        let ids=ids.repeat(2);
        let mut model=NativeModel::load(reader,size,6100).unwrap();
        model.set_hybrid_prefill(true).unwrap();
        assert!(!model.half_prefill);
        let logits=|m:&mut NativeModel| {
            buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4)
                .unwrap().chunks_exact(4).map(|p|f32::from_le_bytes(p.try_into().unwrap())).collect::<Vec<_>>()
        };
        for (start,n) in [(0,385),(17,1025),(0,3000),(0,6000)] {
            let mut arm=|half:bool|{
                model.set_fp16_prefill(false).unwrap();
                model.reset().unwrap();
                if start!=0 {model.greedy(&ids[..start]).unwrap();}
                model.set_fp16_prefill(half).unwrap();
                let first=model.greedy(&ids[start..start+n]).unwrap();
                (first,logits(&mut model))
            };
            let (expected,base)=arm(false);
            let (actual,candidate)=arm(true);
            assert_eq!(expected,actual,"fixture first ID at {start}+{n}");
            let mut squared=0.0f64;
            let mut max=0.0f32;
            for (a,b) in base.iter().zip(&candidate) {
                let diff=(a-b).abs();
                assert!(diff.is_finite());
                squared+=f64::from(diff).powi(2);
                max=max.max(diff);
            }
            println!("FP16_PREFILL n={n} offset={start} first={actual} rms={:.6} max={max:.6}",(squared/base.len() as f64).sqrt());
        }
        model.set_fp16_prefill(false).unwrap();
        assert!(!model.half_prefill);
    }

    /// The largest and the root-mean-square difference of two value lists.
    fn apart(a:&[f32],b:&[f32])->(f32,f64) {
        let mut squared=0.0f64;
        let mut max=0.0f32;
        for (x,y) in a.iter().zip(b) {
            let d=(x-y).abs();
            assert!(d.is_finite(),"non-finite difference");
            squared+=f64::from(d).powi(2);
            max=max.max(d);
        }
        (max,(squared/a.len().max(1) as f64).sqrt())
    }

    fn floats(bytes:&[u8],half:bool)->Vec<f32> {
        if !half { return bytes.chunks_exact(4).map(|p|f32::from_le_bytes(p.try_into().unwrap())).collect(); }
        bytes.chunks_exact(2).map(|p| {
            let h=u16::from_le_bytes(p.try_into().unwrap());
            let (sign,exp,frac)=(u32::from(h>>15),u32::from((h>>10)&31),u32::from(h&1023));
            let magnitude=match exp {
                0=>frac as f32*2f32.powi(-24),
                31=>if frac==0 {f32::INFINITY} else {f32::NAN},
                _=>f32::from_bits((exp+112)<<23|frac<<13),
            };
            if sign==1 {-magnitude} else {magnitude}
        }).collect()
    }

    /// The prompt's final state after one arm: the 24 recurrent states and
    /// histories, the live K/V of the 8 attention layers, and the first logits.
    fn final_state(m:&mut NativeModel,n:usize)->[Vec<f32>;3] {
        use crate::decode_workspace::Persistent;
        let (mut recurrent,mut cache)=(Vec::new(),Vec::new());
        for layer in m.bindings.workspace.persistent().to_vec() {
            match layer {
                Persistent::Recurrent{history,state}=>for r in [history,state] {
                    recurrent.extend(floats(buffer_bytes(&mut m.buffers,r.start,r.byte_len).unwrap(),false));
                },
                Persistent::Attention{key,value}=>for r in [key,value] {
                    let bytes=buffer_bytes(&mut m.buffers,r.start,n*crate::attention_inputs::KV_SLOT_BYTES).unwrap();
                    cache.extend(floats(bytes,crate::attention_inputs::KV_FP16_ENABLED));
                },
            }
        }
        let logits=floats(buffer_bytes(&mut m.buffers,m.bindings.workspace.output().logits,VOCABULARY as usize*4).unwrap(),false);
        [recurrent,cache,logits]
    }

    /// The FP16 route at blocks of 1,024 and of 2,048 positions: final state
    /// and first logits compared bit for bit. LWIE_TEST_LONG_IDS may name a
    /// file of comma-separated IDs to add a longer prompt.
    #[test]
    #[ignore="loads the 9B model and requires exclusive GPU access"]
    fn wide_blocks_leave_the_fp16_route_bit_identical() {
        let f=File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size=f.metadata().unwrap().len();
        let mut reader=BufReader::new(f);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let mut ids=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap().repeat(2);
        let mut cases=vec![3000,6000];
        if let Some(path)=env::var_os("LWIE_TEST_LONG_IDS") {
            ids=std::fs::read_to_string(path).unwrap().trim().split(',').map(|v|v.parse().unwrap()).collect();
            cases.push(ids.len());
        }
        let mut model=NativeModel::load(reader,size,cases.iter().max().unwrap()+4).unwrap();
        model.set_fp16_prefill(true).unwrap();
        for n in cases {
            let mut arm=|width:&str|{
                env::set_var("LWIE_PREFILL_WIDTH",width);
                model.reset().unwrap();
                let first=model.greedy(&ids[..n]).unwrap();
                (first,final_state(&mut model,n))
            };
            let (narrow_id,narrow)=arm("1024");
            let (wide_id,wide)=arm("2048");
            env::remove_var("LWIE_PREFILL_WIDTH");
            assert_eq!(narrow_id,wide_id,"first ID at {n}");
            for (name,i) in [("recurrent",0),("cache",1),("logits",2)] {
                let same=narrow[i].iter().zip(&wide[i]).all(|(a,b)|a.to_bits()==b.to_bits());
                let (max,rms)=apart(&narrow[i],&wide[i]);
                println!("BLOCK_WIDTH n={n} {name}: bit-identical={same} max={max:.6} rms={rms:.6}");
            }
            println!("BLOCK_WIDTH n={n} first={wide_id}");
        }
    }

    #[test]
    #[ignore = "loads OmniCoder and requires exclusive GPU access"]
    fn direct_half_activation_preserves_prefill_state_and_first_logits() {
        let f = File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size = f.metadata().unwrap().len();
        let mut reader = BufReader::new(f);
        let tokenizer = crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader, size).unwrap()).unwrap();
        let ids = crate::text::encode(&tokenizer, include_str!("../tests/fixtures/python_decode_3000.py")).unwrap().repeat(2);
        let cases = [(2048, 0), (2081, 31), (4151, 62)];
        let mut model = NativeModel::load(reader, size, cases.last().unwrap().0 + 4).unwrap();
        model.set_fp16_prefill(true).unwrap();
        env::set_var("LWIE_PREFILL_WIDTH", "2048");
        for (n, expected) in cases {
            let mut arm = |fused: bool| {
                if fused { env::remove_var("LWIE_TEST_UNFUSED_HALF_ACTIVATE"); }
                else { env::set_var("LWIE_TEST_UNFUSED_HALF_ACTIVATE", "1"); }
                hybrid::FUSED_ACTIVATIONS.with(|count| count.set(0));
                hybrid::UP_EPILOGUES.set(0);
                model.reset().unwrap();
                let begin = std::time::Instant::now();
                let first = model.greedy(&ids[..n]).unwrap();
                let wall_ms = begin.elapsed().as_secs_f64() * 1e3;
                let count = hybrid::FUSED_ACTIVATIONS.with(|count| count.get());
                assert_eq!(count, if fused { expected } else { 0 }, "fused calls at {n}");
                let up = hybrid::UP_EPILOGUES.get();
                assert_eq!(up, if fused { expected } else { 0 }, "up epilogues at {n}");
                println!("P09_STATE n={n} fused={fused} calls={count} up_epilogues={up} first={first} wall_ms={wall_ms:.3} allocated={}",
                    model.metal_allocated_bytes());
                (first, final_state(&mut model, n))
            };
            let (baseline_id, baseline) = arm(false);
            let (fused_id, fused) = arm(true);
            assert_eq!(baseline_id, fused_id);
            for (control, candidate) in baseline.into_iter().zip(fused) {
                assert_eq!(control.len(), candidate.len());
                assert!(control.into_iter().zip(candidate).all(|(a, b)| a.to_bits() == b.to_bits()),
                    "direct-half prefill state or logits changed at {n}");
            }
        }
        env::remove_var("LWIE_TEST_UNFUSED_HALF_ACTIVATE");
        env::remove_var("LWIE_PREFILL_WIDTH");
    }

    /// The block products against today's per-query attention, both in the
    /// FP16 route, next to the difference the FP16 route already has against
    /// the strict hybrid route. LWIE_TEST_LONG_IDS may name a file of
    /// comma-separated IDs to add a longer prompt.
    #[test]
    #[ignore="loads the 9B model and requires exclusive GPU access"]
    fn block_attention_stays_within_the_fp16_route() {
        use crate::attention_dispatch::PrefillAttention;
        let f=File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size=f.metadata().unwrap().len();
        let mut reader=BufReader::new(f);
        let tokenizer=crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader,size).unwrap()).unwrap();
        let mut ids=crate::text::encode(&tokenizer,include_str!("../tests/fixtures/python_decode_3000.py")).unwrap().repeat(2);
        let mut cases=vec![(0,385),(17,1025),(0,3000),(0,6000)];
        if let Some(path)=env::var_os("LWIE_TEST_LONG_IDS") {
            ids=std::fs::read_to_string(path).unwrap().trim().split(',').map(|v|v.parse().unwrap()).collect();
            cases.push((0,ids.len()));
        }
        let capacity=cases.iter().map(|&(s,n)|s+n).max().unwrap()+4;
        let mut model=NativeModel::load(reader,size,capacity).unwrap();
        for (start,n) in cases {
            let mut arm=|half:bool,attention:PrefillAttention|{
                model.set_fp16_prefill(false).unwrap();
                model.set_hybrid_prefill(true).unwrap();
                model.reset().unwrap();
                if start!=0 {model.greedy(&ids[..start]).unwrap();}
                model.set_fp16_prefill(half).unwrap();
                model.set_prefill_attention(attention);
                let first=model.greedy(&ids[start..start+n]).unwrap();
                (first,final_state(&mut model,start+n))
            };
            let (strict_id,strict)=arm(false,PrefillAttention::Query);
            let (query_id,query)=arm(true,PrefillAttention::Query);
            let (block_id,block)=arm(true,PrefillAttention::Block);
            assert_eq!(query_id,block_id,"first ID at {start}+{n}");
            for (name,i) in [("recurrent",0),("cache",1),("logits",2)] {
                let (route_max,route_rms)=apart(&strict[i],&query[i]);
                let (block_max,block_rms)=apart(&query[i],&block[i]);
                let (total_max,total_rms)=apart(&strict[i],&block[i]);
                println!("BLOCK_ATTENTION n={n} offset={start} {name}: block-query max={block_max:.6} rms={block_rms:.6}; \
                    fp16-strict max={route_max:.6} rms={route_rms:.6}; block-strict max={total_max:.6} rms={total_rms:.6}");
            }
            println!("BLOCK_ATTENTION n={n} offset={start} first: strict={strict_id} query={query_id} block={block_id}");
        }
        model.set_fp16_prefill(false).unwrap();
    }
}

#[cfg(all(test, feature = "prefill-blocked"))]
mod metal_buffer_lifetime {
    use super::*;

    #[test]
    #[ignore = "allocates shared Metal buffers and checks the device allocation counter"]
    fn dropped_shared_buffers_release_after_a_byte_range_borrow() {
        let device = object(unsafe { lwie_metal_device() }, "No Metal device").unwrap();
        let allocated = || unsafe { lwie_metal_allocated(device.0) };
        let baseline = allocated();
        let bytes = 16 * 1024 * 1024;
        let mut after_drop = [0; 4];
        for (i, observed) in after_drop.iter_mut().enumerate() {
            let buffer = object(unsafe { lwie_metal_shared_buffer(device.0, bytes) }, "No shared Metal buffer").unwrap();
            let at = Slice { buffer: 0, byte_offset: bytes - 2 };
            let mut owners = [buffer];
            buffer_bytes(&mut owners, at, 2).unwrap().copy_from_slice(&[42, i as u8]);
            assert_eq!(buffer_bytes(&mut owners, at, 2).unwrap(), &[42, i as u8]);
            assert!(buffer_bytes(&mut owners, at, 3).is_err());
            drop(owners);
            *observed = allocated();
        }
        assert_eq!(after_drop, [baseline; 4], "Metal retains dropped buffers after a byte range borrow");
    }
}

#[cfg(all(test, feature = "prefill-fp16", feature = "kv-fp16", not(feature = "batch-verify")))]
mod head_major_prefill_checks {
    use super::*;
    use crate::{attention_dispatch::PrefillAttention, attention_inputs::KV_SLOT_BYTES, decode_workspace::Persistent};
    use std::{env, fs::File, io::BufReader};

    #[test]
    #[ignore = "loads OmniCoder and requires exclusive GPU access"]
    fn head_major_prefill_matches_the_original_late_block_bits() {
        const FIRST: usize = 22528;
        const WIDTH: usize = 2048;
        // The last ID stays in the ordinary decoder so this prompt really
        // launches one full 2,048-position prefill block.
        const TOKENS: usize = WIDTH + 1;
        const CAPACITY: usize = FIRST + TOKENS + 4;
        let file = File::open(env::var_os("LWIE_TEST_GGUF").unwrap()).unwrap();
        let size = file.metadata().unwrap().len();
        let mut reader = BufReader::new(file);
        let tokenizer = crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader, size).unwrap()).unwrap();
        let ids = crate::text::encode(&tokenizer, include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        let mut model = NativeModel::load(reader, size, CAPACITY).unwrap();
        model.set_fp16_prefill(true).unwrap();
        model.set_prefill_attention(PrefillAttention::Block);
        #[cfg(feature = "vocab-prune")]
        { model.bindings.vocab_prune = None; }
        let layers = model.bindings.workspace.persistent().to_vec();
        let mut cache_guards = Vec::new();
        let mut live = Vec::new();
        for (i, layer) in layers.into_iter().enumerate() {
            match layer {
                Persistent::Recurrent { history, state } => {
                    live.extend([(history.start, history.byte_len), (state.start, state.byte_len)]);
                }
                Persistent::Attention { key, value } => for (plane, seed) in [(key, 0x2d + (i / 4) as u8), (value, 0x34 + (i / 4) as u8)] {
                    let at = plane.start;
                    buffer_bytes(&mut model.buffers, at, FIRST * KV_SLOT_BYTES).unwrap().fill(seed);
                    let block = Slice { byte_offset: at.byte_offset + FIRST * KV_SLOT_BYTES, ..at };
                    let end = Slice { byte_offset: at.byte_offset + (FIRST + TOKENS) * KV_SLOT_BYTES, ..at };
                    let guard_bytes = (CAPACITY - FIRST - TOKENS) * KV_SLOT_BYTES;
                    buffer_bytes(&mut model.buffers, end, guard_bytes).unwrap().fill(0xaa);
                    live.push((block, TOKENS * KV_SLOT_BYTES));
                    cache_guards.push((at, seed, end, guard_bytes));
                },
            }
        }
        live.push((model.bindings.workspace.output().logits, VOCABULARY as usize * 4));

        let mut arm = |enabled| {
            model.reset().unwrap();
            model.position = FIRST;
            hybrid::HEAD_MAJOR_ATTENTION_TEST.set((enabled, 0));
            let token = model.greedy(&ids[..TOKENS]).unwrap();
            let count = hybrid::HEAD_MAJOR_ATTENTION_TEST.get().1;
            // Plain prefill writes the last layer's K/V and leaves that
            // layer's attention to the ordinary decoder.
            assert_eq!(count, if enabled { crate::qwen35::LAYERS / 4 - 1 } else { 0 });
            assert_eq!(model.position(), FIRST + TOKENS);
            for &(at, seed, end, guard_bytes) in &cache_guards {
                let prefix = buffer_bytes(&mut model.buffers, at, FIRST * KV_SLOT_BYTES).unwrap();
                assert!(prefix.iter().all(|&b| b == seed), "cached prefix was changed");
                let tail = buffer_bytes(&mut model.buffers, end, guard_bytes).unwrap();
                assert!(tail.iter().all(|&b| b == 0xaa), "inactive cache tail was changed");
            }
            let bytes = live.iter().map(|&(at, len)| buffer_bytes(&mut model.buffers, at, len).unwrap().to_vec())
                .collect::<Vec<_>>();
            (token, bytes)
        };
        let (original_id, original) = arm(false);
        let (candidate_id, candidate) = arm(true);
        assert_eq!(original_id, candidate_id);
        for (i, (a, b)) in original.iter().zip(&candidate).enumerate() {
            assert!(a == b, "live recurrent, cache or logits range {i} differs");
        }
        eprintln!("head-major first={FIRST} width={WIDTH} exact_ranges={} exact_bytes={} token={candidate_id}",
                  candidate.len(), candidate.iter().map(Vec::len).sum::<usize>());
        hybrid::HEAD_MAJOR_ATTENTION_TEST.set((true, 0));
    }
}

#[cfg(all(test, feature = "attention-chunked"))]
mod chunked_attention_measurement {
    use super::*;
    use std::{env, fs::File, io::BufReader, time::Instant};

    fn median(values: &mut [f64]) -> f64 {
        values.sort_by(f64::total_cmp);
        values[values.len() / 2]
    }

    /// Same-session paired decode: the prompt is consumed once with the
    /// legacy reader, then every run restores that recurrent state and causal
    /// K/V prefix and generates 100 IDs with one reader. Pairs alternate their
    /// order; A/A pairs of the legacy reader give the noise.
    #[test]
    #[ignore = "loads OmniCoder and times Metal decode; requires exclusive inference access"]
    fn measure_chunked_against_legacy_attention() {
        let file = File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size = file.metadata().unwrap().len();
        let mut reader = BufReader::new(file);
        let tokenizer = crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader, size).unwrap()).unwrap();
        let python = crate::text::encode(&tokenizer, include_str!("../tests/fixtures/python_decode_3000.py")).unwrap();
        assert_eq!(python.len(), 3000);
        let quijote = [1642, 632, 32779, 401, 1147, 855, 6245, 11, 401, 185523, 12371, 874, 220];
        let pairs: usize = env::var("LWIE_TEST_PAIRS").map_or(7, |v| v.parse().unwrap());
        let mut model = NativeModel::load(reader, size, 3100).unwrap();
        let ranges: Vec<_> = model.bindings.reset_ranges().collect();
        println!("CHUNKED kv_fp16={} chunk={}", crate::attention_inputs::KV_FP16_ENABLED, crate::metal::ATTENTION_CHUNK);
        let mut mismatches = Vec::new();

        let only = env::var("LWIE_TEST_TEXT").ok();
        for (name, prompt) in [("quijote", &quijote[..]), ("python", &python[..])] {
            if only.as_deref().is_some_and(|text| text != name) { continue; }
            // End to end: each reader consumes the prompt and generates 100 IDs.
            let mut whole = Vec::new();
            for path in [AttentionPath::Legacy, AttentionPath::Chunked] {
                model.reset().unwrap();
                model.set_attention_path(path).unwrap();
                let mut ids = vec![model.greedy(prompt).unwrap()];
                for i in 0..99 { ids.push(model.greedy(&[ids[i]]).unwrap()); }
                whole.push(ids);
            }
            println!("CHUNKED text={name} context={} end_to_end_ids_equal={}", prompt.len(), whole[0] == whole[1]);
            if whole[0] != whole[1] { mismatches.push(name); }

            model.reset().unwrap();
            model.set_attention_path(AttentionPath::Legacy).unwrap();
            let first = model.greedy(prompt).unwrap();
            let state: Vec<_> = ranges.iter().map(|r| {
                buffer_bytes(&mut model.buffers, r.start, r.byte_len).unwrap().to_vec()
            }).collect();
            let run = |model: &mut NativeModel, path: AttentionPath| {
                for (r, saved) in ranges.iter().zip(&state) {
                    buffer_bytes(&mut model.buffers, r.start, r.byte_len).unwrap().copy_from_slice(saved);
                }
                // Prefix K/V slots are never written by the replay; each suffix
                // slot is overwritten before it is read again.
                model.position = prompt.len();
                model.set_attention_path(path).unwrap();
                let mut ids = Vec::with_capacity(100);
                ids.push(first);
                let start = Instant::now();
                for i in 0..99 { ids.push(model.greedy(&[ids[i]]).unwrap()); }
                (start.elapsed().as_secs_f64() * 1000.0 / 99.0, ids)
            };
            let (_, reference) = run(&mut model, AttentionPath::Legacy);
            let _ = run(&mut model, AttentionPath::Chunked);
            let (mut gains, mut noise) = (Vec::new(), Vec::new());
            for pair in 0..pairs {
                let order = if pair % 2 == 0 { [AttentionPath::Legacy, AttentionPath::Chunked] }
                            else { [AttentionPath::Chunked, AttentionPath::Legacy] };
                let mut times = [0.0; 2];
                for path in order {
                    let (ms, ids) = run(&mut model, path);
                    assert_eq!(ids, reference, "{name}: {path:?} changed the generated IDs");
                    times[usize::from(path == AttentionPath::Chunked)] = ms;
                }
                let (a, _) = run(&mut model, AttentionPath::Legacy);
                let (b, _) = run(&mut model, AttentionPath::Legacy);
                let aa = if pair % 2 == 0 { a - b } else { b - a };
                println!("CHUNKED text={name} pair={} legacy_ms={:.4} chunked_ms={:.4} diff_ms={:.4} aa_diff_ms={aa:.4}",
                    pair + 1, times[0], times[1], times[0] - times[1]);
                gains.push(times[0] - times[1]);
                noise.push(aa.abs());
            }
            let (low, high) = (gains.iter().copied().fold(f64::MAX, f64::min), gains.iter().copied().fold(f64::MIN, f64::max));
            println!("CHUNKED text={name} context={} ids_equal=true saved_ms_per_token median={:.4} min={low:.4} max={high:.4} aa_abs_median={:.4} aa_abs_max={:.4}",
                prompt.len(), median(&mut gains), median(&mut noise.clone()), noise.iter().copied().fold(0.0, f64::max));
        }
        assert!(mismatches.is_empty(), "end-to-end IDs differ on {mismatches:?}");
    }
}

#[cfg(all(test, feature = "prefill-fp16"))]
mod compact_prefill_checks {
    use super::*;
    use crate::{attention_inputs::KV_SLOT_BYTES, decode_workspace::Persistent};
    use std::{env, fs::File, io::BufReader};

    #[derive(Clone, Copy, Debug)]
    enum Mode { Blocked, StrictHybrid, Half }

    fn set(model: &mut NativeModel, mode: Mode) {
        model.set_fp16_prefill(false).unwrap();
        model.set_hybrid_prefill(false).unwrap();
        model.set_blocked_prefill(false).unwrap();
        match mode {
            Mode::Blocked => model.set_blocked_prefill(true).unwrap(),
            Mode::StrictHybrid => model.set_hybrid_prefill(true).unwrap(),
            Mode::Half => model.set_fp16_prefill(true).unwrap(),
        }
    }

    fn live(model: &mut NativeModel, n: usize) -> Vec<Vec<u8>> {
        let spans: Vec<_> = model.bindings.workspace.persistent().iter().flat_map(|p| match *p {
            Persistent::Recurrent { history, state } =>
                [(history.start, history.byte_len), (state.start, state.byte_len)],
            Persistent::Attention { key, value } =>
                [(key.start, n * KV_SLOT_BYTES), (value.start, n * KV_SLOT_BYTES)],
        }).chain(std::iter::once((model.bindings.workspace.output().logits, VOCABULARY as usize * 4)))
          .collect();
        spans.into_iter().map(|(start, n)| buffer_bytes(&mut model.buffers, start, n).unwrap().to_vec()).collect()
    }

    fn case(model: &mut NativeModel, ids: &[u32], mode: Mode, width: usize, layout: bool)
        -> (u32, Vec<Vec<u8>>, usize)
    {
        set(model, mode);
        model.reset().unwrap();
        if matches!(mode, Mode::Blocked) { env::set_var("LWIE_TEST_LEGACY_PREFILL_TAIL", "1"); }
        else { env::remove_var("LWIE_TEST_LEGACY_PREFILL_TAIL"); }
        if layout { env::remove_var("LWIE_TEST_DISJOINT_PREFILL"); }
        else { env::set_var("LWIE_TEST_DISJOINT_PREFILL", "1"); }
        env::set_var("LWIE_PREFILL_WIDTH", width.to_string());
        let wanted = (!matches!(mode, Mode::Blocked)).then_some(width);
        model.allocate_blocked_prefill(wanted).unwrap();
        let plan = model.blocked_prefill.as_ref().unwrap();
        if let Some(width) = wanted { assert!(plan.plan.has_wide_hybrid(width)); }
        let bytes = plan.plan.bytes();
        let ptr = unsafe { lwie_metal_buffer_range(plan._buffer.0, 0, bytes) };
        assert!(!ptr.is_null());
        // Poison outside the graph. Every live read must come from a write
        // in this invocation, even when padded rows share the arena.
        unsafe { slice::from_raw_parts_mut(ptr, bytes).fill(0xff); }
        let beyond: Vec<_> = model.bindings.workspace.persistent().iter().filter_map(|p| match *p {
            Persistent::Attention { key, value } => Some([key, value]),
            _ => None,
        }).flatten().map(|r| Slice {
            byte_offset: r.start.byte_offset + ids.len() * KV_SLOT_BYTES, ..r.start
        }).collect();
        for &s in &beyond { buffer_bytes(&mut model.buffers, s, KV_SLOT_BYTES).unwrap().fill(0xa7); }
        hybrid::FUSED_ACTIVATIONS.with(|count| count.set(0));
        hybrid::ATTENTION_STAGING.set((layout, 0));
        let first = model.greedy(ids).unwrap();
        let (_, reused) = hybrid::ATTENTION_STAGING.replace((true, 0));
        let staged = layout && matches!(mode, Mode::Half) && width == 2048;
        assert_eq!(reused, if staged { 7 * 2 + 1 } else { 0 });
        let fused = hybrid::FUSED_ACTIVATIONS.with(|count| count.get());
        assert_eq!(fused, if matches!(mode, Mode::Half) && width == 2048 { 31 } else { 0 });
        for &s in &beyond {
            assert!(buffer_bytes(&mut model.buffers, s, KV_SLOT_BYTES).unwrap().iter().all(|&b| b == 0xa7),
                "wrote into the non-live K/V slot");
        }
        (first, live(model, ids.len()), bytes)
    }

    #[test]
    #[ignore = "loads OmniCoder and requires exclusive access to the GPU"]
    fn compact_prefill_reuses_workspace_without_changing_live_state() {
        let file = File::open(env::var_os("LWIE_TEST_GGUF").expect("point at OmniCoder Q8_0")).unwrap();
        let size = file.metadata().unwrap().len();
        let mut reader = BufReader::new(file);
        let tokenizer = crate::bpe::ByteBpe::from_gguf(crate::gguf::read_tokenizer(&mut reader, size).unwrap()).unwrap();
        let ids = crate::text::encode(&tokenizer, include_str!("../tests/fixtures/python_decode_3000.py")).unwrap().repeat(2);
        let mut model = NativeModel::load(reader, size, 4122).unwrap();
        for (mode, width, n) in [(Mode::Blocked, 512, 565), (Mode::StrictHybrid, 1024, 1052),
                                 (Mode::Half, 2048, 2070), (Mode::Half, 4096, 4118)] {
            let (expected, base, old_bytes) = case(&mut model, &ids[..n], mode, width, false);
            let (actual, candidate, new_bytes) = case(&mut model, &ids[..n], mode, width, true);
            assert_eq!(old_bytes - new_bytes, 123_648 * width);
            assert_eq!(actual, expected);
            assert!(candidate == base, "aliased prefill changed live state at {mode:?}, {width}, {n}");
        }

        for var in ["LWIE_TEST_DISJOINT_PREFILL", "LWIE_TEST_LEGACY_PREFILL_TAIL", "LWIE_PREFILL_WIDTH"] {
            env::remove_var(var);
        }
    }
}
