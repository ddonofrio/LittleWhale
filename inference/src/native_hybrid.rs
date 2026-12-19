//! Hybrid FP32 prefill projections. The GPU and CPU write separate complete
//! output rows, aligned to the tile size, and both must finish before the next
//! encoder can consume the result. Steady-state generation never enters here.
use super::*;
use crate::metal::{Encoder, Kernel};

pub(super) const WORKSPACE_WORDS: usize = 4096 * 12288 * WIDE_CPU_PERCENT as usize / 100;
pub(super) const MIN_PROMPT: usize = 257;
const CPU_PERCENT: u32 = 20;
const WIDE_CPU_PERCENT: u32 = 28;
const WIDE_MIN_POSITIONS: u32 = 960;
const MIN_POSITIONS: u32 = 256;

extern "C" {
    fn lwie_hybrid_commit(command: *const c_void);
    fn lwie_hybrid_wait(command: *const c_void) -> i32;
    fn lwie_hybrid_product(
        weights: *const u8, input: *const f32, output: *mut f32,
        dense: *mut f32, m: u32, k: u32, n: u32, xstride: u32,
        ystride: u32, start: u32, layout: u32, partitions: u32,
    );
}

extern "C" {
    fn lwie_metal_gpu_interval(command: *const c_void, start: *mut f64, end: *mut f64);
    fn lwie_metal_host_seconds() -> f64;
}

/// Host seconds on the clock Metal stamps command buffers with.
pub(super) fn host_seconds() -> f64 { unsafe { lwie_metal_host_seconds() } }

/// What `LWIE_PREFILL_PROFILE` asks for: `coarse` keeps the one command
/// buffer and times encoding, the wait for the GPU to start, the GPU and the
/// return; `stages` also cuts a command buffer wherever the block or the kind
/// of work changes, committed without waiting, so each one's GPU time is that
/// stage's. The GPU work and its order are unchanged in both.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ProfileMode { Coarse, Stages }

pub(super) fn profile_mode() -> Option<ProfileMode> {
    match std::env::var("LWIE_PREFILL_PROFILE").as_deref() {
        Ok("coarse") => Some(ProfileMode::Coarse),
        Ok("stages") => Some(ProfileMode::Stages),
        _ => None,
    }
}

/// A kind of work. Projections and their FP16 operand staging carry the
/// matrix shape (rows, columns), which names the projection family.
/// What `LWIE_STEP_PROFILE` asks for single-position steps: `coarse`,
/// `stages`, or `alternate` (coarse and stages by turns, so that the same
/// run gives both the unsplit step time and its split).
pub(super) fn step_profile_mode() -> Option<ProfileMode> {
    static STEPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    match std::env::var("LWIE_STEP_PROFILE").as_deref() {
        Ok("coarse") => Some(ProfileMode::Coarse),
        Ok("stages") => Some(ProfileMode::Stages),
        Ok("alternate") => Some(if STEPS.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 2 == 0 {
            ProfileMode::Coarse } else { ProfileMode::Stages }),
        _ => None,
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Stage {
    #[cfg(feature = "prefill-fp16")]
    UpActivate(u32, u32),
    StageWeights(u32, u32), StageInputs(u32, u32), Multiply(u32, u32), Attention, Convolution,
    DeltaInputs, DeltaStep, DeltaOutput, Norm, Activate, AttentionPrepare, KvPack, Embed, Vocab, Other,
}

impl std::fmt::Display for Stage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::StageWeights(m, k) => write!(f, "stage_weights_{m}x{k}"),
            Self::StageInputs(m, k) => write!(f, "stage_inputs_{m}x{k}"),
            Self::Multiply(m, k) => write!(f, "multiply_{m}x{k}"),
            #[cfg(feature = "prefill-fp16")]
            Self::UpActivate(m, k) => write!(f, "up_activate_{m}x{k}"),
            other => write!(f, "{}", format!("{other:?}").to_lowercase()),
        }
    }
}

/// The shape a projection dispatch's inline words give: rows, then 32-wide blocks.
fn shape(inline: Option<(usize, &[u8])>) -> (u32, u32) {
    inline.filter(|(_, p)| p.len() >= 8).map_or((0, 0), |(_, p)| (word(p, 0), word(p, 1) * 32))
}

fn stage(kernel: Kernel, inline: Option<(usize, &[u8])>) -> Stage {
    #[cfg(feature = "vocab-prune")]
    if matches!(kernel, Kernel::VocabNorm | Kernel::VocabHigh | Kernel::VocabSeedTile | Kernel::VocabSeedAll
        | Kernel::VocabExactSeed | Kernel::VocabExactKept) { return Stage::Vocab; }
    #[cfg(feature = "ffn-down-tile")]
    if kernel == Kernel::FfnDownTile { return Stage::Multiply(4096, 12288); }
    #[cfg(feature = "recurrent-gates-fused")]
    if kernel == Kernel::RecurrentGatePair { return Stage::Multiply(64, 4096); }
    #[cfg(feature = "kv-shared")]
    if kernel == Kernel::AttentionShared { return Stage::Attention; }
    #[cfg(feature = "kv-fp16")]
    if matches!(kernel, Kernel::AttentionF16 | Kernel::AttentionSharedF16) { return Stage::Attention; }
    #[cfg(feature = "kv-fp16")]
    if kernel == Kernel::PackKvF16 { return Stage::KvPack; }
    #[cfg(feature = "attention-chunked")]
    if matches!(kernel, Kernel::AttentionChunks | Kernel::AttentionChunksF16 | Kernel::AttentionMerge
        | Kernel::AttentionChunksSplit | Kernel::AttentionChunksSplitF16 | Kernel::AttentionMergeSplit) {
        return Stage::Attention;
    }
    #[cfg(feature = "prefill-fp16")]
    if kernel == Kernel::PrefillHalfDeltaTwo { return Stage::DeltaStep; }
    #[cfg(feature = "prefill-fp16")]
    if kernel == Kernel::PrefillHalfUp { let (m, k) = shape(inline); return Stage::UpActivate(m, k); }
    #[cfg(feature = "speculative")]
    if matches!(kernel, Kernel::Spec(..)) { let (m, k) = shape(inline); return Stage::Multiply(m, k); }
    match kernel {
        Kernel::ArgmaxTiles | Kernel::ArgmaxFinal => Stage::Vocab,
        Kernel::PrefillPack => { let (m, k) = shape(inline); Stage::StageWeights(m, k) }
        Kernel::Q8MatVec | Kernel::PrefillTile | Kernel::PrefillTileWide | Kernel::PrefillTileInterleaved
            | Kernel::Q8Four => { let (m, k) = shape(inline); Stage::Multiply(m, k) }
        Kernel::FfnGateUp | Kernel::FfnFour => Stage::Multiply(24576, 4096),
        Kernel::Attention | Kernel::PrefillAttention | Kernel::PrefillAttentionHalf | Kernel::PrefillAttentionPair
            | Kernel::PrefillAttentionPairHalf => Stage::Attention,
        Kernel::Convolution | Kernel::PrefillConv => Stage::Convolution,
        Kernel::DeltaInputs | Kernel::PrefillDeltaInputs => Stage::DeltaInputs,
        Kernel::DeltaStep | Kernel::PrefillDeltaStep => Stage::DeltaStep,
        Kernel::DeltaOutput | Kernel::PrefillDeltaOutput => Stage::DeltaOutput,
        Kernel::ResidualRms | Kernel::PrefillRms => Stage::Norm,
        Kernel::PrefillActivate => Stage::Activate,
        Kernel::PrepareHeads | Kernel::PrefillPrepare | Kernel::PrefillKeys => Stage::AttentionPrepare,
        Kernel::PrefillCacheLive => Stage::KvPack,
        Kernel::Embedding | Kernel::PrefillEmbed | Kernel::PrefillEmbedNorm => Stage::Embed,
        _ => Stage::Other,
    }
}

struct Profile {
    mode: ProfileMode,
    /// Index and live positions of the current block; width 0 for
    /// single-position steps.
    block: (u32, u32),
    /// Block and stage of the work in the current command buffer.
    label: ((u32, u32), Stage),
    used: bool,
    started: f64,
    committed: Vec<(((u32, u32), Stage), Pending, f64)>,
}

#[cfg(feature="prefill-fp16")]
#[derive(Clone, Copy, PartialEq, Eq)]
struct HalfInput {
    source: Slice,
    positions: u32,
    columns: u32,
    stride: u32,
}

struct HybridEncoder<'a> {
    profile: Option<Profile>,
    queue: &'a OwnedMetal,
    pending: Option<Pending>,
    pipelines: &'a Pipelines,
    handles: &'a [*const c_void],
    weight: Option<(Slice,u32)>,
    dense: &'a mut [f32],
    interleaved_pack: bool,
    #[cfg(feature="prefill-fp16")]
    half_slots: Option<(Slice,Slice)>,
    #[cfg(feature="prefill-fp16")]
    direct_half_activation: bool,
    #[cfg(feature="prefill-fp16")]
    up_gate: Option<Slice>,
    #[cfg(feature="prefill-fp16")]
    half_activation_source: Option<Slice>,
    #[cfg(feature="prefill-fp16")]
    staged_half_input: Option<HalfInput>,
    #[cfg(feature="prefill-fp16")]
    share_half_input: bool,
    #[cfg(feature="prefill-fp16")]
    attention: crate::attention_dispatch::PrefillAttention,
}

#[cfg(all(test, feature="prefill-fp16"))]
thread_local! {
    pub(super) static HEAD_MAJOR_ATTENTION_TEST: std::cell::Cell<(bool, usize)> =
        const { std::cell::Cell::new((true, 0)) };
}

/// The block-product launch that replaces a per-query prefill attention
/// launch of the FP16 prefill, or `None` to keep it. The per-query kernels
/// take one position (four threadgroups) or, paired, two positions (two
/// threadgroups) per K/V head, and the block's first position at buffer 4.
#[cfg(feature="prefill-fp16")]
fn block_attention(choice:crate::attention_dispatch::PrefillAttention,kernel:Kernel,groups:u32,
                   inline:Option<(usize,&[u8])>)->Option<(Kernel,u32,[u8;8])> {
    let (block,per_position)=match kernel {
        Kernel::PrefillAttention=>(Kernel::PrefillAttentionBlock,4),
        Kernel::PrefillAttentionHalf=>(Kernel::PrefillAttentionBlockHalf,4),
        Kernel::PrefillAttentionPair=>(Kernel::PrefillAttentionBlock,2),
        Kernel::PrefillAttentionPairHalf=>(Kernel::PrefillAttentionBlockHalf,2),
        _=>return None,
    };
    let Some((4,p))=inline else {return None};
    let (first,n)=(word(p,0),groups/per_position);
    if n==0 || !choice.block(first+n) {return None;}
    // Benchmark coverage was thirteen full 2,048-query blocks whose last
    // positions had 24,576 through 49,152 keys.
    let head_major = block == Kernel::PrefillAttentionBlockHalf && n == 2048
        && (22528..=47104).contains(&first);
    #[cfg(test)]
    let head_major = head_major && HEAD_MAJOR_ATTENTION_TEST.get().0;
    let block = if head_major { Kernel::PrefillAttentionBlockHalfHeadMajor } else { block };
    let mut params=[0u8;8];
    params[..4].copy_from_slice(&first.to_le_bytes());
    params[4..].copy_from_slice(&n.to_le_bytes());
    Some((block,4*n.div_ceil(crate::metal::PREFILL_ATTENTION_BLOCK_ROWS),params))
}

fn percent(m: u32, k: u32, n: u32) -> u32 {
    if n < MIN_POSITIONS {
        return 0;
    }
    let is_ffn = matches!((m, k), (12288, 4096) | (4096, 12288));
    if n < 384 {
        // At this width CPU expansion and extra joins amortize only for FFN.
        return if is_ffn { 10 } else { 0 };
    }
    let is_large_projection = k == 4096 && matches!(m, 4096 | 8192);
    if !(is_ffn || is_large_projection) { return 0; }
    #[cfg(test)]
    if std::env::var_os("LWIE_TEST_SERIAL_HYBRID_BLAS").is_some() { return CPU_PERCENT; }
    if n >= WIDE_MIN_POSITIONS { WIDE_CPU_PERCENT } else { CPU_PERCENT }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cpu_split_amortizes_weight_expansion_and_preserves_workspace_limit() {
        for (m, k) in [(12288, 4096), (4096, 12288), (8192, 4096), (4096, 4096)] {
            let ffn = m == 12288 || k == 12288;
            assert_eq!(percent(m, k, 224), 0);
            assert_eq!(percent(m, k, 256), if ffn { 10 } else { 0 });
            assert_eq!(percent(m, k, 352), if ffn { 10 } else { 0 });
            assert_eq!(percent(m, k, 384), 20);
            assert_eq!(percent(m, k, 928), 20);
            assert_eq!(percent(m, k, 960), 28);
            assert_eq!(percent(m, k, 1024), 28);
            for n in [256, 384, 512, 960, 1024] {
                for tile in [32, 64] {
                    let rows = m * percent(m, k, n) / 100 / tile * tile;
                    assert!(rows as usize * k as usize <= WORKSPACE_WORDS);
                }
            }
        }
        assert_eq!(percent(1024, 4096, 512), 0);
    }
}

fn word(bytes: &[u8], i: usize) -> u32 {
    u32::from_le_bytes(bytes[i*4..(i+1)*4].try_into().unwrap())
}

impl HybridEncoder<'_> {
    fn encoder(&self) -> io::Result<MetalEncoder<'_>> {
        let pending=self.pending.as_ref().ok_or_else(||io::Error::other("Missing hybrid encoder"))?;
        unsafe {MetalEncoder::new(pending.encoder.0,self.pipelines,self.handles)}
    }

    fn range(&self, s: Slice, bytes: usize) -> io::Result<*mut u8> {
        let handle=self.handles.get(s.buffer).ok_or_else(||io::Error::other("Missing hybrid buffer"))?;
        let ptr=unsafe {lwie_metal_buffer_range(*handle,s.byte_offset,bytes)};
        if ptr.is_null() {Err(io::Error::other("Invalid hybrid buffer range"))} else {Ok(ptr)}
    }

    fn project(&mut self, kernel:Kernel, threads:u32,b:&[Slice],p:(usize,&[u8])) -> io::Result<()> {
        let [m,k,xs,ys,n]=[word(p.1,0),word(p.1,1)*32,word(p.1,2),word(p.1,3),word(p.1,4)*32];
        let tile_rows=if kernel==Kernel::PrefillTileWide {64}else{32};
        let share=percent(m,k,n);
        let partitions=if share==WIDE_CPU_PERCENT {8}else{1};
        let cpu_rows=m*share/100/tile_rows*tile_rows;
        let gpu_rows=m-cpu_rows;
        let kernel=if self.interleaved_pack {Kernel::PrefillTileInterleaved} else {kernel};
        if cpu_rows as usize*k as usize > self.dense.len() {
            return Err(io::Error::other("Hybrid FP32 scratch too small"));
        }
        let (source,layout)=self.weight.take().ok_or_else(||io::Error::other("Missing hybrid weight layout"))?;
        let w=self.range(source,(m*k/32*34) as usize)?;
        let x=self.range(b[1],((n-1)*xs+k) as usize*4)?;
        let y=self.range(b[2],((n-1)*ys+m) as usize*4)?;

        // This wait makes the current input and packed weight prefix ready.
        self.pending.take().ok_or_else(||io::Error::other("Missing hybrid command"))?.finish()?;
        let mut gpu=Pending::begin(self.queue)?;
        unsafe {MetalEncoder::new(gpu.encoder.0,self.pipelines,self.handles)?}
            .dispatch(kernel,gpu_rows/tile_rows*(n/32),threads,b,Some(p))?;
        gpu.end();
        // Both readers see complete input/weights. The output segments do not
        // overlap even within a cache line. Join before any further dispatch.
        unsafe {
            lwie_hybrid_commit(gpu.buffer.0);
            lwie_hybrid_product(w,x.cast(),y.cast(),self.dense.as_mut_ptr(),m,k,n,xs,ys,gpu_rows,layout,partitions);
            if lwie_hybrid_wait(gpu.buffer.0)!=0 {
                return Err(io::Error::other("Hybrid Metal projection did not complete"));
            }
        }
        self.pending=Some(Pending::begin(self.queue)?);
        Ok(())
    }
}

#[cfg(feature="prefill-fp16")]
fn use_fp16(m:u32,k:u32,n:u32)->bool {
    m%64==0 && k%64==0 && n>=32 && n%32==0 && m*k<=4096*12288
}

impl HybridEncoder<'_> {
    /// Follow the block and the stage; in `stages` mode, commit the current
    /// command buffer without waiting when either changes.
    fn observe(&mut self, kernel: Kernel, groups: u32, inline: Option<(usize, &[u8])>) -> io::Result<()> {
        self.observe_as(kernel, groups, inline, None)
    }

    fn observe_as(&mut self, kernel: Kernel, _groups: u32, inline: Option<(usize, &[u8])>, forced: Option<Stage>)
        -> io::Result<()>
    {
        let Some(profile) = self.profile.as_mut() else { return Ok(()) };
        if kernel == Kernel::ResidualRms && profile.block.1 != 0 { profile.block = (profile.block.0 + 1, 0); }
        let next = (profile.block, forced.unwrap_or_else(|| stage(kernel, inline)));
        let split = profile.mode == ProfileMode::Stages && profile.used && next != profile.label;
        let label = profile.label;
        profile.label = next;
        profile.used = true;
        if split {
            let mut done = self.pending.take().ok_or_else(|| io::Error::other("Missing hybrid command"))?;
            done.end();
            unsafe { lwie_hybrid_commit(done.buffer.0) };
            self.profile.as_mut().unwrap().committed.push((label, done, host_seconds()));
            self.pending = Some(Pending::begin(self.queue)?);
        }
        Ok(())
    }

    /// Commit the last command buffer, wait for it and print where the time
    /// went: one `prefill_stage` line per block and stage, then the totals.
    fn finish_profiled(&mut self, mut profile: Profile) -> io::Result<()> {
        let mut last = self.pending.take().ok_or_else(|| io::Error::other("Missing hybrid command"))?;
        last.end();
        unsafe { lwie_hybrid_commit(last.buffer.0) };
        let committed = host_seconds();
        profile.committed.push((profile.label, last, committed));
        let failed = unsafe { lwie_hybrid_wait(profile.committed.last().unwrap().1.buffer.0) };
        let done = host_seconds();
        if failed != 0 { return Err(io::Error::other("Metal command did not complete")); }
        let mut stages: Vec<(((u32, u32), Stage), f64, usize)> = Vec::new();
        let (mut busy, mut first_start, mut last_end) = (0.0, f64::INFINITY, 0.0_f64);
        for (label, pending, _) in &profile.committed {
            if unsafe { lwie_hybrid_wait(pending.buffer.0) } != 0 {
                return Err(io::Error::other("Metal command did not complete"));
            }
            let (mut start, mut end) = (0.0, 0.0);
            unsafe { lwie_metal_gpu_interval(pending.buffer.0, &mut start, &mut end) };
            if end <= start { continue; }
            busy += end - start;
            first_start = first_start.min(start);
            last_end = last_end.max(end);
            match stages.iter_mut().find(|s| s.0 == *label) {
                Some(s) => { s.1 += end - start; s.2 += 1; }
                None => stages.push((*label, end - start, 1)),
            }
        }
        let first_commit = profile.committed[0].2;
        let ms = |s: f64| s * 1e3;
        if profile.mode == ProfileMode::Stages {
            for (((index, width), stage), seconds, count) in &stages {
                eprintln!("prefill_stage block={index} width={width} stage={stage} gpu_ms={:.3} buffers={count}",
                    ms(*seconds));
            }
        }
        eprintln!("prefill_profile buffers={} encode_ms={:.3} start_delay_ms={:.3} gpu_busy_ms={:.3} gpu_span_ms={:.3} \
            gaps_ms={:.3} return_ms={:.3} wall_ms={:.3}",
            profile.committed.len(), ms(first_commit - profile.started), ms(first_start - first_commit), ms(busy),
            ms(last_end - first_start), ms(last_end - first_start - busy), ms(done - last_end), ms(done - profile.started));
        Ok(())
    }
}

#[cfg(feature="prefill-fp16")]
const DIRECT_HALF_POSITIONS: u32 = 2048;

#[cfg(all(test, feature="prefill-fp16"))]
thread_local! {
    pub(super) static ATTENTION_STAGING: std::cell::Cell<(bool, usize)> = const { std::cell::Cell::new((true, 0)) };
    pub(super) static UP_EPILOGUES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    pub(super) static FUSED_ACTIVATIONS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

impl Encoder for HybridEncoder<'_> {
    #[cfg(feature="prefill-fp16")]
    fn fuse_prefill_up(&mut self, gate: Slice) -> bool {
        if self.half_slots.is_none() || !self.direct_half_activation { return false; }
        self.up_gate = Some(gate);
        true
    }

    fn begin_prefill_block(&mut self, positions: u32) {
        if let Some(profile) = self.profile.as_mut() {
            profile.block = (profile.block.0 + 1, positions);
        }
    }

    #[cfg(feature="prefill-fp16")]
    fn share_prefill_input(&mut self) {
        #[cfg(test)]
        if !ATTENTION_STAGING.get().0 { return; }
        self.share_half_input = self.half_slots.is_some();
    }

    fn dispatch(&mut self,kernel:Kernel,groups:u32,threads:u32,bindings:&[Slice],
                inline:Option<(usize,&[u8])>) -> io::Result<()> {
        self.observe(kernel, groups, inline)?;
        #[cfg(feature="prefill-fp16")]
        if !matches!(kernel, Kernel::PrefillPack | Kernel::PrefillTile | Kernel::PrefillTileWide) {
            self.staged_half_input = None;
            self.share_half_input = false;
        }
        #[cfg(feature="prefill-fp16")]
        if (self.half_activation_source.is_some() || self.up_gate.is_some())
            && !matches!(kernel, Kernel::PrefillPack | Kernel::PrefillTile | Kernel::PrefillTileWide)
        {
            return Err(io::Error::other("Incomplete FP16 feed-forward projection"));
        }
        if kernel==Kernel::PrefillPack {
            if let Some((_,params))=inline {
                self.weight=Some((bindings[0],word(params,4)));
                let [m,k,n,tile_rows]=[word(params,0),word(params,1)*32,word(params,2),word(params,3)];
                #[cfg(feature="prefill-fp16")]
                if self.half_slots.is_some() && use_fp16(m,k,n) {return Ok(());}
                self.interleaved_pack=tile_rows==64 && n>=384 && percent(m,k,n)!=0;
                #[cfg(test)]
                if std::env::var_os("LWIE_TEST_ROW_MAJOR_PACK").is_some() {
                    self.interleaved_pack=false;
                }
                if self.interleaved_pack {
                    let mut p: [u8;20]=params.try_into().unwrap();
                    // The CPU retains the original weight layout. Only
                    // the GPU scratch uses the interleaved destination.
                    p[16]|=4;
                    return self.encoder()?.dispatch(kernel,groups,threads,bindings,Some((2,&p)));
                }
            }
        }
        #[cfg(feature="prefill-fp16")]
        if self.half_slots.is_some() {
            if let Some((block, groups, params)) = block_attention(self.attention, kernel, groups, inline) {
                self.encoder()?.dispatch(block, groups, threads, bindings, Some((4, &params)))?;
                #[cfg(test)]
                if block == Kernel::PrefillAttentionBlockHalfHeadMajor {
                    HEAD_MAJOR_ATTENTION_TEST.with(|value| {
                        let (enabled, count) = value.get();
                        value.set((enabled, count + 1));
                    });
                }
                return Ok(());
            }
        }
        #[cfg(feature="prefill-fp16")]
        if self.half_slots.is_some() && kernel==Kernel::PrefillDeltaStep && groups==1024 && threads==128 {
            if let Some((4,p))=inline {
                let width=word(p,0);
                if width>=256 {
                    #[cfg(test)]
                    let enabled=std::env::var_os("LWIE_TEST_SINGLE_DELTA_ROW").is_none();
                    #[cfg(not(test))]
                    let enabled=true;
                    if enabled {
                        return self.encoder()?.dispatch(Kernel::PrefillHalfDeltaTwo,groups/2,threads,bindings,inline);
                    }
                }
            }
        }
        if matches!(kernel,Kernel::PrefillTile|Kernel::PrefillTileWide) {
            if let Some(p)=inline {
                let [m,k,n]=[word(p.1,0),word(p.1,1)*32,word(p.1,4)*32];
                #[cfg(feature="prefill-fp16")]
                let share_half_input = std::mem::take(&mut self.share_half_input);
                #[cfg(feature="prefill-fp16")]
                let staged_half_input = self.staged_half_input.take();
                #[cfg(feature="prefill-fp16")]
                let direct_half_input = if let Some(source) = self.half_activation_source.take() {
                    if source != bindings[1] || k != crate::qwen35::FFN as u32 || m != crate::qwen35::WIDTH as u32
                        || n != DIRECT_HALF_POSITIONS || word(p.1, 2) != k
                    {
                        return Err(io::Error::other("Invalid down projection for direct half activation"));
                    }
                    true
                } else { false };
                #[cfg(feature="prefill-fp16")]
                if let Some((w,x))=self.half_slots.filter(|_|use_fp16(m,k,n)) {
                    let (source,layout)=self.weight.take().ok_or_else(||io::Error::other("Missing FP16 prefill weights"))?;
                    let param=|v:[u32;4]|v.map(u32::to_le_bytes).concat();
                    let xs=word(p.1,2);
                    self.observe_as(Kernel::PrefillHalfWeight,0,None,Some(Stage::StageWeights(m,k)))?;
                    self.encoder()?.dispatch(Kernel::PrefillHalfWeight,m*k/512,128,&[source,w],Some((2,&param([m,k/32,layout,0]))))?;
                    if !direct_half_input {
                        let input = HalfInput { source: bindings[1], positions: n, columns: k, stride: xs };
                        let reuse = share_half_input && staged_half_input == Some(input);
                        #[cfg(test)]
                        if reuse {
                            let (enabled, count) = ATTENTION_STAGING.get();
                            ATTENTION_STAGING.set((enabled, count + 1));
                        }
                        if !reuse {
                            self.observe_as(Kernel::PrefillHalfInput,0,None,Some(Stage::StageInputs(m,k)))?;
                            self.encoder()?.dispatch(Kernel::PrefillHalfInput,n*k/512,128,&[bindings[1],x],Some((2,&param([k,xs,0,0]))))?;
                        }
                        // Group outputs are disjoint from the normalized
                        // source. Other compute invalidates this staging.
                        if n == DIRECT_HALF_POSITIONS && k == crate::qwen35::WIDTH as u32 {
                            self.staged_half_input = Some(input);
                        }
                    }
                    self.encoder()?.buffer_barrier()?;
                    let mut args=[0u8;20];
                    args.copy_from_slice(p.1);
                    args[8..12].copy_from_slice(&k.to_le_bytes());
                    if let Some(gate) = self.up_gate.take() {
                        if direct_half_input || n != DIRECT_HALF_POSITIONS || m != crate::qwen35::FFN as u32
                            || k != crate::qwen35::WIDTH as u32 || word(p.1, 3) != m || gate == bindings[2]
                        {
                            return Err(io::Error::other("Invalid fused up projection"));
                        }
                        self.observe(Kernel::PrefillHalfUp, 0, Some((4, &args)))?;
                        self.encoder()?.dispatch(Kernel::PrefillHalfUp, m/64*(n/64), 64,
                            &[w,x,gate,bindings[2]], Some((4,&args)))?;
                        self.half_activation_source = Some(bindings[2]);
                        #[cfg(test)]
                        {
                            FUSED_ACTIVATIONS.set(FUSED_ACTIVATIONS.get() + 1);
                            UP_EPILOGUES.set(UP_EPILOGUES.get() + 1);
                        }
                        return Ok(());
                    }
                    // The preceding up tile wrote the half input to its own
                    // output plane. The usual x plane was live throughout it.
                    let x = if direct_half_input { bindings[1] } else { x };
                    let (tile,rows,positions,workers)=if n%64==0 {
                        (Kernel::PrefillHalfTile64,64,64,64)
                    } else if m%128==0 {
                        (Kernel::PrefillHalfTile128x32,128,32,128)
                    } else {
                        (Kernel::PrefillHalfProjection,64,32,128)
                    };
                    self.observe_as(tile,0,None,Some(Stage::Multiply(m,k)))?;
                    return self.encoder()?.dispatch(tile,m/rows*(n/positions),workers,&[w,x,bindings[2]],Some((3,&args)));
                }
                if percent(m,k,n)!=0 {
                    return self.project(kernel,threads,bindings,p);
                }
            }
        }
        self.encoder()?.dispatch(kernel,groups,threads,bindings,inline)
    }

    fn buffer_barrier(&mut self)->io::Result<()> {
        self.encoder()?.buffer_barrier()
    }
}

pub(super) fn execute(model:&NativeModel,tokens:&[u32],end:usize,dense:&mut[f32],head:Option<&FedHead>) -> io::Result<()> {
    let mode=profile_mode();
    let started=host_seconds();
    #[cfg(feature="prefill-fp16")]
    const W:usize=4096*12288*2;
    // The activations of the widest block, as FP16, for the widest input row.
    #[cfg(feature="prefill-fp16")]
    let x=model.blocked_prefill.as_ref().map_or(1024,|p|p.plan.widest().max(1024))*12288*2;
    #[cfg(feature="prefill-fp16")]
    let mut extras=Vec::new();
    // The table: the trunk's buffers, the fed head's, then the FP16 staging.
    let base=model.handles.len();
    #[cfg_attr(not(feature="prefill-fp16"),allow(unused_mut))]
    let mut handles=fed_handles(&model.handles,head).into_owned();
    #[cfg(feature="prefill-fp16")]
    let mut half_slots=None;
    #[cfg(feature="prefill-fp16")]
    if model.half_prefill {
        let rec=unsafe{lwie_metal_working_set(model.device.0)};
        let bytes=model.resident_bytes+model.blocked_prefill.as_ref().map_or(0,|p|p.plan.bytes() as u64)+(W+x+dense.len()*4) as u64;
        if rec!=0 && bytes>rec {return Err(io::Error::other("FP16 staging exceeds the Metal working set"));}
        for size in [W,x] {
            extras.push(object(unsafe{lwie_metal_shared_buffer(model.device.0,size)},"Cannot allocate FP16 staging buffer")?);
        }
        let base=handles.len();
        handles.extend(extras.iter().map(|b|b.0));
        half_slots=Some((Slice{buffer:base,byte_offset:0},Slice{buffer:base+1,byte_offset:0}));
    }
    if mode.is_some() { eprintln!("prefill_host staging_alloc_ms={:.3}",(host_seconds()-started)*1e3); }
    let mut encoder=HybridEncoder {
        profile:mode.map(|mode| Profile {mode,block:(0,0),label:((0,0),Stage::Other),used:false,started:host_seconds(),
            committed:Vec::new()}),
        queue:&model.queue,pending:Some(Pending::begin(&model.queue)?),pipelines:&model.pipelines,
        handles:&handles,
        weight:None,dense,
        #[cfg(feature="prefill-fp16")]
        half_slots,
        #[cfg(feature="prefill-fp16")]
        direct_half_activation: head.is_none()
            && (!cfg!(test) || std::env::var_os("LWIE_TEST_UNFUSED_HALF_ACTIVATE").is_none()),
        #[cfg(feature="prefill-fp16")]
        up_gate: None,
        #[cfg(feature="prefill-fp16")]
        half_activation_source: None,
        #[cfg(feature="prefill-fp16")]
        staged_half_input: None,
        #[cfg(feature="prefill-fp16")]
        share_half_input: false,
        #[cfg(feature="prefill-fp16")]
        attention:model.prefill_attention,
        interleaved_pack:false,
    };
    let plan=&model.blocked_prefill.as_ref().ok_or_else(||io::Error::other("No blocked prefill plan"))?.plan;
    let feed=block_feed(head,base);
    let consumed=plan.encode_hybrid(&mut encoder,&model.bindings,model.position,tokens,feed.as_ref())?;
    if consumed>=tokens.len() { return Err(io::Error::other("Empty hybrid prompt")); }
    for (offset,&id) in tokens[consumed..].iter().enumerate() {
        let position=model.position+consumed+offset;
        feed_before(&mut encoder,&model.bindings,head,base,position,id)?;
        if position+1==end {
            model.dispatch.encode_greedy(&mut encoder,&model.bindings,position,id)?;
        } else {
            model.dispatch.encode_token(&mut encoder,&model.bindings,position,id)?;
        }
        feed_after(&mut encoder,&model.bindings,head,base)?;
    }
    if let Some(profile)=encoder.profile.take() { return encoder.finish_profiled(profile); }
    encoder.pending.take().ok_or_else(||io::Error::other("Missing hybrid command"))?.finish()
}

/// One plain greedy step at `position`, profiled as `execute` profiles a
/// prompt (`LWIE_PREFILL_PROFILE`); the arithmetic is the plain step's.
pub(super) fn profile_step(model:&NativeModel,position:usize,token:u32,mode:ProfileMode) -> io::Result<()> {
    let mut dense=[0f32;0];
    let mut encoder=HybridEncoder {
        profile:Some(Profile {mode,block:(0,0),label:((0,0),Stage::Other),used:false,started:host_seconds(),
            committed:Vec::new()}),
        queue:&model.queue,pending:Some(Pending::begin(&model.queue)?),pipelines:&model.pipelines,
        handles:&model.handles,weight:None,dense:&mut dense,
        #[cfg(feature="prefill-fp16")]
        half_slots:None,
        #[cfg(feature="prefill-fp16")]
        direct_half_activation: false,
        #[cfg(feature="prefill-fp16")]
        up_gate: None,
        #[cfg(feature="prefill-fp16")]
        half_activation_source: None,
        #[cfg(feature="prefill-fp16")]
        staged_half_input: None,
        #[cfg(feature="prefill-fp16")]
        share_half_input: false,
        #[cfg(feature="prefill-fp16")]
        attention:model.prefill_attention,
        interleaved_pack:false,
    };
    model.dispatch.encode_greedy(&mut encoder,&model.bindings,position,token)?;
    let profile=encoder.profile.take().unwrap();
    encoder.finish_profiled(profile)
}

#[cfg(all(test,feature="prefill-fp16"))]
mod block_attention_tests {
    use super::*;
    use crate::attention_dispatch::PrefillAttention;

    #[test]
    fn fused_up_has_its_own_profile_stage() {
        let mut words = [0; 20];
        words[..4].copy_from_slice(&12_288_u32.to_le_bytes());
        words[4..8].copy_from_slice(&128_u32.to_le_bytes());
        let mark = stage(Kernel::PrefillHalfUp, Some((4, &words)));
        assert_eq!(mark, Stage::UpActivate(12_288, 4_096));
        assert_eq!(mark.to_string(), "up_activate_12288x4096");
    }

    fn first(position:u32)->[u8;4] { position.to_le_bytes() }

    #[test]
    fn every_per_query_launch_becomes_one_block_launch_of_the_same_cache_precision() {
        let p=first(3000);
        for (kernel,groups,block) in [
            (Kernel::PrefillAttention,4*17,Kernel::PrefillAttentionBlock),
            (Kernel::PrefillAttentionHalf,4*17,Kernel::PrefillAttentionBlockHalf),
            (Kernel::PrefillAttentionPair,2*512,Kernel::PrefillAttentionBlock),
            (Kernel::PrefillAttentionPairHalf,2*1024,Kernel::PrefillAttentionBlockHalf),
        ] {
            let n=groups/if matches!(kernel,Kernel::PrefillAttention|Kernel::PrefillAttentionHalf) {4} else {2};
            let (got,launch,params)=block_attention(PrefillAttention::Block,kernel,groups,Some((4,&p))).unwrap();
            assert_eq!(got,block);
            assert_eq!(launch,4*n.div_ceil(crate::metal::PREFILL_ATTENTION_BLOCK_ROWS));
            assert_eq!(params[..4],p);
            assert_eq!(u32::from_le_bytes(params[4..].try_into().unwrap()),n);
        }
    }

    #[test]
    fn late_full_fp16_attention_uses_only_the_measured_head_major_route() {
        let route = |position: u32, n: u32, kernel: Kernel, groups_per_position: u32| {
            let at = first(position);
            block_attention(PrefillAttention::Block, kernel, n * groups_per_position, Some((4, &at))).unwrap()
        };
        for position in (22528..=47104).step_by(2048) {
            for (kernel, groups) in [(Kernel::PrefillAttentionHalf, 4), (Kernel::PrefillAttentionPairHalf, 2)] {
                let (block, launch, params) = route(position, 2048, kernel, groups);
                assert_eq!(crate::native_encoder::entry(block), "lwie_prefill_attention_block_half_head_major",
                    "unexpected full-block route at {position}");
                assert_eq!(launch, 4 * 2048 / crate::metal::PREFILL_ATTENTION_BLOCK_ROWS);
                assert_eq!(params[..4], position.to_le_bytes());
                assert_eq!(params[4..], 2048_u32.to_le_bytes());
            }
        }
        for (start, width) in [(22527, 2048), (47105, 2048), (22528, 2047), (22528, 2049)] {
            assert_eq!(route(start, width, Kernel::PrefillAttentionHalf, 4).0, Kernel::PrefillAttentionBlockHalf);
        }
        assert_eq!(route(22528, 2048, Kernel::PrefillAttention, 4).0, Kernel::PrefillAttentionBlock);
        let at = first(22528);
        assert!(block_attention(PrefillAttention::Query, Kernel::PrefillAttentionHalf, 4 * 2048, Some((4, &at))).is_none());
    }

    #[test]
    fn the_choice_and_the_threshold_keep_the_per_query_kernels() {
        let p=first(100);
        assert!(block_attention(PrefillAttention::Query,Kernel::PrefillAttentionHalf,64,Some((4,&p))).is_none());
        let at=|t:u32| PrefillAttention::Auto(std::num::NonZeroU32::new(t).unwrap());
        // 100 cached keys before a block of 16 positions: its last sees 116.
        assert!(block_attention(at(116),Kernel::PrefillAttentionHalf,64,Some((4,&p))).is_some());
        assert!(block_attention(at(117),Kernel::PrefillAttentionHalf,64,Some((4,&p))).is_none());
        assert!(block_attention(PrefillAttention::Block,Kernel::PrefillTile,64,Some((4,&p))).is_none());
        assert!(block_attention(PrefillAttention::Block,Kernel::PrefillAttentionHalf,64,None).is_none());
    }
}
