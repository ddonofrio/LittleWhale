//! Layer-major processing of known prompt positions. Never selects a token;
//! the ordinary decode path handles the real last input position and output.
use std::io;

use crate::{
    attention_inputs::{KV_FP16_ENABLED, KV_SLOT_BYTES, KvSlot, ROTARY_PAIRS},
    embedding,
    metal::{Encoder, Kernel, Slice},
    model_bindings::{Bindings, BoundMixer},
    qwen35::{FFN, KV_WIDTH, RECURRENT_QKV, RECURRENT_RANK, WIDTH},
    residual_rms,
};

const HIDDEN: usize = WIDTH as usize;
const INTERMEDIATE: usize = FFN as usize;
const KEY_VALUE: usize = KV_WIDTH as usize;
const QKV: usize = RECURRENT_QKV as usize;
const RANK: usize = RECURRENT_RANK as usize;
const CHUNK_WIDTHS: [usize; 2] = [512, 4];
const TILE: usize = 32;
const MIN_PADDED_TAIL: usize = 16;
pub(crate) const MIN_PROMPT: usize = MIN_PADDED_TAIL + 1;

#[cfg(test)]
fn legacy_tail() -> bool { std::env::var_os("LWIE_TEST_LEGACY_PREFILL_TAIL").is_some() }
#[cfg(not(test))]
fn legacy_tail() -> bool { false }

pub(crate) fn min_prompt() -> usize {
    if legacy_tail() { TILE + 1 } else { MIN_PROMPT }
}
#[cfg(feature="prefill-hybrid")]
const HYBRID_FULL_WIDTH: usize = 1024;
#[cfg(feature="prefill-hybrid")]
pub(crate) const MIN_WIDE_HYBRID_PROMPT: usize = HYBRID_FULL_WIDTH + 1;
/// Wide block of the FP16 route for prompts that fill at least one: the
/// FP16 copy of the weights is staged once per block, so a block twice as
/// wide pays it half as often per position. It adds 144 MiB of block workspace.
#[cfg(feature="prefill-hybrid")]
const HALF_FULL_WIDTH: usize = 2048;

/// Width of the wide hybrid block for a prompt. `LWIE_PREFILL_WIDTH` picks
/// 1024, 2048 or 4096 for every route, or `auto` (the default): 2048 for the
/// FP16 route once a prompt fills a block of that width, 1024 otherwise.
#[cfg(feature="prefill-hybrid")]
pub(crate) fn hybrid_width(prompt:usize,half:bool)->io::Result<usize> {
    let raw=std::env::var("LWIE_PREFILL_WIDTH").unwrap_or_else(|_|"auto".into());
    if raw=="auto" { return Ok(auto_width(prompt,half)); }
    raw.parse().ok().filter(|w| [1024,2048,4096].contains(w)).ok_or_else(||
        io::Error::new(io::ErrorKind::InvalidInput,"LWIE_PREFILL_WIDTH must be auto, 1024, 2048 or 4096"))
}

#[cfg(feature="prefill-hybrid")]
fn auto_width(prompt:usize,half:bool)->usize {
    if half && prompt>HALF_FULL_WIDTH {HALF_FULL_WIDTH} else {HYBRID_FULL_WIDTH}
}

/// What a block hands the model's MTP head: its weights and cache, as
/// slices of the encoder's buffer table. A block given one completes its
/// last layer, so that every position's final normalized hidden state
/// exists, then catches the head's cache up on the block's positions in one
/// batch: the head's input stage, its K and V projections, and its key
/// normalization and rotation, as the head's own catch-up does for one
/// position (`native_model::mtp`).
#[cfg(feature = "mtp")]
#[derive(Clone, Copy, Debug)]
pub(crate) struct HeadFeed {
    pub enorm: Slice,
    pub hnorm: Slice,
    pub eh_proj: Slice,
    pub attn_norm: Slice,
    pub key: Slice,
    pub value: Slice,
    pub query_norm: Slice,
    pub key_norm: Slice,
    pub key_cache: Slice,
    pub value_cache: Slice,
    /// The trunk's final normalized hidden state of the position before the
    /// block, which the block's first position reads; the block leaves its
    /// own last one here.
    pub pending: Slice,
    /// The head's cache slot of absolute position p is `p - origin`.
    pub origin: usize,
    pub capacity: usize,
}

#[cfg(all(test, feature = "mtp"))]
thread_local! {
    /// The (first position, count) of every catch-up handed to a head, in
    /// encoding order: blocks here, serial steps in `native_model`.
    pub(crate) static FED: std::cell::RefCell<Vec<(usize, usize)>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Without the `mtp` feature no block feeds a head: the type has no value,
/// so every test of one folds away.
#[cfg(not(feature = "mtp"))]
#[derive(Clone, Copy, Debug)]
pub(crate) enum HeadFeed {}

#[derive(Clone, Copy)]
enum WeightLayout {
    RowBlocks = 0,
    SplitRows = 1,
    DownTiles = 2,
}

#[derive(Clone, Copy)]
struct Plane {
    slice: Slice,
    stride: usize,
}

impl Plane {
    fn at(self, position: usize) -> Slice {
        Slice {
            byte_offset: self.slice.byte_offset + position * self.stride * 4,
            ..self.slice
        }
    }
}

struct Workspace {
    wide_rows: bool,
    n: usize,          // Live positions allowed to update model state.
    storage_n: usize,  // Physical width of the independent projection plane.
    len: usize,
    hidden: Plane,
    norm: Plane,
    qkv: Plane,
    z: Plane,
    alpha: Plane,
    beta: Plane,
    gates: Plane,
    mixed: Plane,
    projected: Plane,
    gate: Plane,
    up: Plane,
    key: Plane,
    value: Plane,
    packed: Slice,
}

impl Workspace {
    fn new(buffer: usize, n: usize, wide_rows: bool) -> Self {
        #[cfg(test)]
        if std::env::var_os("LWIE_TEST_DISJOINT_PREFILL").is_some() {
            return Self::new_disjoint(buffer, n, wide_rows);
        }
        let mut len = 0;
        let mut plane = |width: usize| {
            let stride = width.div_ceil(64) * 64;
            let slice = Slice { buffer, byte_offset: len };
            len += stride * 4 * n;
            Plane { slice, stride }
        };
        let hidden = plane(HIDDEN);
        let norm = plane(HIDDEN);
        let projected = plane(HIDDEN);
        let gate = plane(INTERMEDIATE);
        let up = plane(INTERMEDIATE);
        let packed = Slice { buffer, byte_offset: len };
        len += HIDDEN * INTERMEDIATE / 32 * 34;

        // A mixer no longer needs these planes when the FFN projections
        // start. The gate becomes the activation, then the head input.
        const RANK_STRIDE: usize = RANK.div_ceil(64) * 64;
        const GATE_STRIDE: usize = (2 * RANK).div_ceil(64) * 64;
        const _: () = assert!(QKV % 64 == 0 && HIDDEN % 64 == 0 && KEY_VALUE % 64 == 0);
        const _: () = assert!(QKV + HIDDEN <= INTERMEDIATE);
        const _: () = assert!(HIDDEN + 2 * KEY_VALUE + 2 * RANK_STRIDE + GATE_STRIDE <= INTERMEDIATE);
        let qkv = Plane { slice: gate.slice, stride: QKV };
        let z = Plane { slice: qkv.at(n), stride: HIDDEN };
        let mixed = Plane { slice: up.slice, stride: HIDDEN };
        let key = Plane { slice: mixed.at(n), stride: KEY_VALUE };
        let value = Plane { slice: key.at(n), stride: KEY_VALUE };
        let alpha = Plane { slice: value.at(n), stride: RANK_STRIDE };
        let beta = Plane { slice: alpha.at(n), stride: RANK_STRIDE };
        let gates = Plane { slice: beta.at(n), stride: GATE_STRIDE };
        Self { wide_rows, n, storage_n:n, len, hidden, norm, qkv, z, alpha, beta, gates, mixed, projected,
            gate, up, key, value, packed }
    }

    #[cfg(test)]
    fn new_disjoint(buffer: usize, n: usize, wide_rows: bool) -> Self {
        let mut len = 0;
        let mut plane = |width: usize| {
            let stride = width.div_ceil(64) * 64;
            let slice = Slice { buffer, byte_offset: len };
            len += stride * 4 * n;
            Plane { slice, stride }
        };
        let hidden = plane(HIDDEN);
        let norm = plane(HIDDEN);
        let qkv = plane(QKV);
        let z = plane(HIDDEN);
        let alpha = plane(RANK);
        let beta = plane(RANK);
        let gates = plane(2 * RANK);
        let mixed = plane(HIDDEN);
        let projected = plane(HIDDEN);
        // Preserve the original separate activation allocation in this layout control.
        let _activation = plane(INTERMEDIATE);
        let gate = plane(INTERMEDIATE);
        let up = plane(INTERMEDIATE);
        let key = plane(KEY_VALUE);
        let value = plane(KEY_VALUE);
        let packed = Slice { buffer, byte_offset: len };
        // One reusable matrix; no extra copy of the complete model.
        len += HIDDEN * INTERMEDIATE / 32 * 34;
        Self { wide_rows, n, storage_n:n, len, hidden, norm, qkv, z, alpha, beta, gates, mixed, projected,
            gate, up, key, value, packed }
    }

    fn project(&self, e: &mut impl Encoder, weights: Slice, input: Plane, output: Plane,
               rows: usize, cols: usize) -> io::Result<()> {
        self.project_layout(e,weights,input,output,rows,cols,WeightLayout::RowBlocks)
    }

    fn project_layout(&self,e:&mut impl Encoder, weights:Slice,input:Plane,output:Plane,
                      rows:usize,cols:usize,layout:WeightLayout)->io::Result<()> {
        let p = params([rows as u32, (cols/32) as u32, input.stride as u32,
            output.stride as u32, (self.storage_n/32) as u32]);
        if self.storage_n == 4 {
            #[cfg(feature = "ffn-down-tile")]
            if matches!(layout,WeightLayout::DownTiles) {
                for i in 0..self.storage_n {
                    e.dispatch(Kernel::FfnDownTile,(rows/16) as u32,128,
                        &[weights,input.at(i),output.at(i)],None)?;
                }
                return e.buffer_barrier();
            }
            debug_assert!(matches!(layout,WeightLayout::RowBlocks));
            return e.dispatch(Kernel::Q8Four,(rows/4) as u32,128,
                &[weights,input.slice,output.slice], Some((3,&p[..16])));
        }
        // Read ordinary Q8_0 and transpose its blocks and scales, preserving
        // their exact bytes. Keep the existing resident layout for generation.
        let (kernel, tile_rows) = if self.wide_rows && rows % 64 == 0 {
            (Kernel::PrefillTileWide, 64)
        } else {
            (Kernel::PrefillTile, 32)
        };
        // The pack shader uses rows, blocks and source layout. The
        // hybrid encoder uses the other words for projection geometry.
        let pack=params([rows as u32,(cols/32) as u32,self.storage_n as u32,tile_rows as u32,layout as u32]);
        e.dispatch(Kernel::PrefillPack,(rows/16*(cols/256)) as u32,128,
            &[weights,self.packed],Some((2,&pack)))?;
        e.buffer_barrier()?;
        e.dispatch(kernel,(rows/tile_rows*(self.storage_n/32)) as u32,128,
            &[self.packed,input.slice,output.slice],Some((3,&p)))?;
        e.buffer_barrier()
    }

    /// Bind one transient list of table indices per grid. Only the trunk
    /// starts with an RMS norm. The head needs raw rows for concatenation.
    fn embed(&self, e:&mut impl Encoder, table:Slice, tokens:&[u32], norm:Option<Slice>) -> io::Result<()> {
        debug_assert_eq!((self.hidden.stride, self.norm.stride), (HIDDEN, HIDDEN));
        embedding::encode_rows::<{ crate::metal::EMBED_ROWS }>(e, table, self.hidden.slice,
            tokens, norm.map(|weights| (weights, self.norm.slice)))
    }

    fn normalize(&self,e:&mut impl Encoder, residual:Plane, weights:Slice) -> io::Result<()> {
        let p=params([1e-6f32.to_bits(),1]);
        e.dispatch(Kernel::PrefillRms,self.n as u32,residual_rms::THREADS,
            &[self.hidden.slice,residual.slice,weights,self.norm.slice],Some((4,&p[..8])))?;
        e.buffer_barrier()
    }

    fn encode(&self,e:&mut impl Encoder, b:&Bindings, start:usize, tokens:&[u32],
              head:Option<&HeadFeed>,_full_block:bool)->io::Result<()> {
        debug_assert_eq!(tokens.len(),self.n);
        // Without a head the last layer stops at its K/V, the only part of
        // it later decode reads. With one it runs to the output norm.
        let complete=head.is_some();
        #[cfg(feature="prefill-fp16")]
        let share = _full_block && !complete && self.n == HALF_FULL_WIDTH && self.storage_n == HALF_FULL_WIDTH;
        #[cfg(not(feature="prefill-fp16"))]
        let share = false;
        e.begin_prefill_block(self.n as u32);
        self.embed(e,b.embedding,tokens,Some(b.layers().first().ok_or_else(unsupported)?.norm))?;
        for (index,layer) in b.layers().iter().enumerate() {
            let last=index+1==b.layers().len();
            match &layer.mixer {
                BoundMixer::Recurrent {weights:w,work}=>{
                    for (tensor,plane,rows) in [(w.qkv,self.qkv,QKV),(w.z,self.z,HIDDEN),
                        (w.alpha,self.alpha,RANK),(w.beta,self.beta,RANK)] {
                        self.project(e,tensor,self.norm,plane,rows,HIDDEN)?;
                    }
                    e.buffer_barrier()?;
                    let p=params([self.n as u32,(start%3) as u32]);
                    e.dispatch(Kernel::PrefillConv,64,128,
                        &[self.qkv.slice,work.history,w.convolution],Some((3,&p[..8])))?;
                    e.buffer_barrier()?;
                    let eps=1e-6f32.to_le_bytes();
                    e.dispatch(Kernel::PrefillDeltaInputs,(self.n*32) as u32,32,
                        &[self.qkv.slice,self.alpha.slice,self.beta.slice,w.dt_bias,w.a,self.gates.slice],Some((6,&eps)))?;
                    e.buffer_barrier()?;
                    e.dispatch(Kernel::PrefillDeltaStep,1024,128,
                        &[self.qkv.slice,self.gates.slice,work.state,self.mixed.slice],Some((4,&p[..4])))?;
                    e.buffer_barrier()?;
                    e.dispatch(Kernel::PrefillDeltaOutput,(self.n*32) as u32,32,
                        &[self.mixed.slice,self.z.slice,w.norm],Some((3,&eps)))?;
                    e.buffer_barrier()?;
                    self.project(e,w.output,self.mixed,self.projected,HIDDEN,HIDDEN)?;
                }
                BoundMixer::Attention {weights:w,work}=>{
                    if !last || complete { self.project(e,w.query_gate,self.norm,self.qkv,2*HIDDEN,HIDDEN)?; }
                    let slot=KvSlot::new(start,b.workspace.capacity()).ok_or_else(unsupported)?;
                    let key=offset(work.key_cache,slot.byte_offset);
                    let value=offset(work.value_cache,slot.byte_offset);
                    let padded=self.n!=self.storage_n;
                    let targets=if KV_FP16_ENABLED || padded {(self.key,self.value)} else {
                        (Plane {slice:key,stride:KV_SLOT_BYTES/4}, Plane {slice:value,stride:KV_SLOT_BYTES/4})
                    };
                    if (!last || complete) && share { e.share_prefill_input(); }
                    self.project(e,w.key,self.norm,targets.0,KEY_VALUE,HIDDEN)?;
                    if share { e.share_prefill_input(); }
                    self.project(e,w.value,self.norm,targets.1,KEY_VALUE,HIDDEN)?;
                    e.buffer_barrier()?;
                    let rope=offset(work.rotation_table,start*ROTARY_PAIRS*8);
                    let eps=1e-6f32.to_le_bytes();
                    // Both kernels normalize and rotate keys with the same arithmetic.
                    let keys_only=last && !complete;
                    let prep=if keys_only {Kernel::PrefillKeys} else {Kernel::PrefillPrepare};
                    e.dispatch(prep,(self.n*if keys_only{4}else{20}) as u32,32,
                        &[self.qkv.slice,targets.0.slice,w.query_norm,w.key_norm,rope],Some((5,&eps)))?;
                    e.buffer_barrier()?;
                    #[cfg(feature="kv-fp16")]
                    if KV_FP16_ENABLED {
                        e.dispatch(Kernel::PackKvF16,(self.n*2) as u32,128,
                            &[self.key.slice,self.value.slice,key,value],None)?;
                        e.buffer_barrier()?;
                    }
                    if padded && !KV_FP16_ENABLED {
                        e.dispatch(Kernel::PrefillCacheLive,(self.n*2) as u32,128,
                            &[self.key.slice,self.value.slice,key,value],None)?;
                        e.buffer_barrier()?;
                    }
                    // Later decode only observes this last layer's cached K/V.
                    if last && !complete { return Ok(()); }
                    let paired=self.wide_rows && self.n>=32;
                    #[cfg(test)]
                    let paired=paired && std::env::var_os("LWIE_TEST_SINGLE_PREFILL_ATTENTION").is_none();
                    let attention=match (KV_FP16_ENABLED,paired) {
                        (true,true)=>Kernel::PrefillAttentionPairHalf,
                        (false,true)=>Kernel::PrefillAttentionPair,
                        (true,false)=>Kernel::PrefillAttentionHalf,
                        (false,false)=>Kernel::PrefillAttention,
                    };
                    e.dispatch(attention,(self.n*if paired {2}else{4}) as u32,128,
                        &[self.qkv.slice,work.key_cache,work.value_cache,self.mixed.slice],Some((4,&(start as u32).to_le_bytes())))?;
                    e.buffer_barrier()?;
                    self.project(e,w.output,self.mixed,self.projected,HIDDEN,HIDDEN)?;
                }
            }
            e.buffer_barrier()?;
            self.normalize(e,self.projected,layer.post_attention_norm)?;
            let mut activation = self.gate;
            if self.storage_n==4 {
                let p=params([INTERMEDIATE as u32,(HIDDEN/32) as u32,HIDDEN as u32,INTERMEDIATE as u32]);
                e.dispatch(Kernel::FfnFour,(INTERMEDIATE/4) as u32,128,
                    &[layer.ffn_gate,layer.ffn_up,self.norm.slice,self.gate.slice],Some((4,&p[..16])))?;
            } else {
                let layout=if cfg!(feature="split-ffn") {WeightLayout::SplitRows} else {WeightLayout::RowBlocks};
                self.project_layout(e,layer.ffn_gate,self.norm,self.gate,INTERMEDIATE,HIDDEN,layout)?;
                let fused = self.n == 2048 && self.storage_n == self.n && e.fuse_prefill_up(self.gate.slice);
                self.project_layout(e,layer.ffn_up,self.norm,self.up,INTERMEDIATE,HIDDEN,layout)?;
                if fused {
                    activation = self.up;
                } else {
                    e.dispatch(Kernel::PrefillActivate,(INTERMEDIATE*self.n/128) as u32,128,
                        &[self.gate.slice,self.up.slice],None)?;
                }
            }
            e.buffer_barrier()?;
            let layout=if cfg!(all(feature="ffn-down-tile",not(feature="batch-verify"))) {WeightLayout::DownTiles} else {WeightLayout::RowBlocks};
            self.project_layout(e,layer.ffn_down,activation,self.projected,HIDDEN,INTERMEDIATE,layout)?;
            e.buffer_barrier()?;
            let next_norm=b.layers().get(index+1).map_or(b.output_norm,|l|l.norm);
            self.normalize(e,self.projected,next_norm)?;
        }
        // A test can time the completed last layer without the catch-up.
        #[cfg(all(test,feature="mtp"))]
        let head=head.filter(|_| std::env::var_os("LWIE_TEST_FEED_LAYER_ONLY").is_none());
        #[cfg(feature="mtp")]
        if let Some(head)=head { self.encode_head(e,b,start,tokens,head)?; }
        Ok(())
    }

    /// Catch the head's cache up on this block's positions after the last
    /// layer left their final normalized hidden states in `norm`: slot
    /// `start + r` from the token at `start + r` and the hidden state of the
    /// position before it. Leaves the block's last hidden state in the
    /// head's pending row. Writes only the block's scratch planes (`hidden`
    /// is dead after the output norm) and the head's cache and pending row;
    /// never the trunk's state or caches.
    #[cfg(feature="mtp")]
    fn encode_head(&self,e:&mut impl Encoder,b:&Bindings,start:usize,tokens:&[u32],head:&HeadFeed)->io::Result<()> {
        let local=start.checked_sub(head.origin).ok_or_else(unsupported)?;
        if local+self.n>head.capacity { return Err(unsupported()); }
        #[cfg(test)]
        FED.with(|f| f.borrow_mut().push((start,self.n)));
        self.embed(e,b.embedding,tokens,None)?;
        // The FFN is done. Its gate holds the concatenation until eh_proj
        // consumes it, before the head can reuse the mixer planes.
        let concat=Plane {slice:self.gate.slice,stride:2*HIDDEN};
        let mut input=[0u8;8];
        input[..4].copy_from_slice(&1e-6f32.to_le_bytes());
        input[4..].copy_from_slice(&(concat.stride as u32).to_le_bytes());
        e.dispatch(Kernel::MtpPrefillInput,(self.n*2) as u32,256,
            &[self.hidden.slice,self.norm.slice,head.pending,head.enorm,head.hnorm,concat.slice],Some((6,&input)))?;
        e.buffer_barrier()?;
        e.dispatch(Kernel::MtpCopy,32,128,&[self.norm.at(self.n-1),head.pending],None)?;
        self.project(e,head.eh_proj,concat,self.projected,HIDDEN,2*HIDDEN)?;
        let rms=params([1e-6f32.to_bits(),0]);
        e.dispatch(Kernel::PrefillRms,self.n as u32,residual_rms::THREADS,
            &[self.projected.slice,self.projected.slice,head.attn_norm,self.mixed.slice],Some((4,&rms[..8])))?;
        e.buffer_barrier()?;
        self.project(e,head.key,self.mixed,self.key,KEY_VALUE,HIDDEN)?;
        self.project(e,head.value,self.mixed,self.value,KEY_VALUE,HIDDEN)?;
        e.buffer_barrier()?;
        let rope=offset(b.workspace.rotation().start,start*ROTARY_PAIRS*8);
        e.dispatch(Kernel::PrefillKeys,(self.n*4) as u32,32,
            &[self.qkv.slice,self.key.slice,head.query_norm,head.key_norm,rope],Some((5,&1e-6f32.to_le_bytes())))?;
        e.buffer_barrier()?;
        let slot=local*KV_SLOT_BYTES;
        let caches=[offset(head.key_cache,slot),offset(head.value_cache,slot)];
        #[cfg(feature="kv-fp16")]
        if KV_FP16_ENABLED {
            e.dispatch(Kernel::PackKvF16,(self.n*2) as u32,128,&[self.key.slice,self.value.slice,caches[0],caches[1]],None)?;
            return e.buffer_barrier();
        }
        e.dispatch(Kernel::PrefillCacheLive,(self.n*2) as u32,128,&[self.key.slice,self.value.slice,caches[0],caches[1]],None)?;
        e.buffer_barrier()
    }
}

pub(crate) struct Plan {
    widths: [Workspace; CHUNK_WIDTHS.len()],
    #[cfg(feature="prefill-hybrid")]
    wide_hybrid: Option<Workspace>,
}

impl Plan {
    pub(crate) fn new(buffer:usize,wide_rows:bool)->Self {
        Self {
            widths: CHUNK_WIDTHS.map(|n| Workspace::new(buffer, n, wide_rows)),
            #[cfg(feature="prefill-hybrid")]
            wide_hybrid: None,
        }
    }

    pub(crate) fn bytes(&self)->usize {
        #[cfg(feature="prefill-hybrid")]
        if let Some(full)=&self.wide_hybrid { return full.len; }
        self.widths[0].len
    }

    #[cfg(feature="prefill-hybrid")]
    pub(crate) fn with_wide_hybrid(mut self,width:usize) -> Self {
        let w=&self.widths[0];
        self.wide_hybrid=Some(Workspace::new(w.hidden.slice.buffer,width,w.wide_rows));
        self
    }

    /// Whether the plan holds a wide hybrid block of exactly `width`.
    #[cfg(feature="prefill-hybrid")]
    pub(crate) fn has_wide_hybrid(&self,width:usize)->bool { self.wide_hybrid.as_ref().is_some_and(|w|w.n==width) }

    /// Positions of the widest block the plan encodes.
    #[cfg(feature="prefill-hybrid")]
    pub(crate) fn widest(&self)->usize { self.wide_hybrid.as_ref().unwrap_or(&self.widths[0]).n }

    #[cfg(feature="prefill-hybrid")]
    pub(crate) fn encode_hybrid(&self,e:&mut impl Encoder,b:&Bindings,start:usize,
                                tokens:&[u32],head:Option<&HeadFeed>)->io::Result<usize> {
        let full=if tokens.len()>=MIN_WIDE_HYBRID_PROMPT {
            self.wide_hybrid.as_ref().unwrap_or(&self.widths[0])
        } else {
            &self.widths[0]
        };
        self.encode_with_width(e,b,start,tokens,full,head)
    }

    /// Encode full blocks, retaining at least the last ID for greedy decode.
    /// With `head`, every block also catches the MTP head's cache up on its
    /// positions, in order; the caller feeds it the positions left.
    pub(crate) fn encode(&self,e:&mut impl Encoder,b:&Bindings,start:usize,
                         tokens:&[u32],head:Option<&HeadFeed>)->io::Result<usize> {
        self.encode_with_width(e,b,start,tokens,&self.widths[0],head)
    }

    fn encode_with_width(&self,e:&mut impl Encoder,b:&Bindings,start:usize,
                         tokens:&[u32],full:&Workspace,head:Option<&HeadFeed>)->io::Result<usize> {
        if tokens.is_empty() { return Ok(0); }
        let mut consumed=0;
        while consumed + full.n < tokens.len() {
            full.encode(e, b, start + consumed, &tokens[consumed..consumed + full.n], head, true)?;
            consumed += full.n;
        }
        // Keep the remaining complete 32-position tiles in a single block
        // so each projection packs its weights only once for this tail.
        let tail = (tokens.len() - 1 - consumed) / TILE * TILE;
        if tail != 0 {
            let work = Workspace::new(full.hidden.slice.buffer, tail, full.wide_rows);
            work.encode(e, b, start + consumed, &tokens[consumed..consumed + tail], head, false)?;
            consumed += tail;
        }
        // The last partial tile uses the existing workspace. Projection
        // lanes do not exchange data across positions; stateful dispatches
        // and cache writes see only the live prefix, not its padding.
        let remaining = tokens.len() - 1 - consumed;
        if remaining >= MIN_PADDED_TAIL && !legacy_tail() {
            debug_assert!(remaining < TILE);
            let mut work = Workspace::new(full.hidden.slice.buffer, TILE, full.wide_rows);
            work.n = remaining;
            work.encode(e, b, start + consumed, &tokens[consumed..consumed+remaining], head, false)?;
            return Ok(consumed + remaining);
        }
        let small = &self.widths[1];
        while consumed + small.n < tokens.len() {
            small.encode(e, b, start + consumed, &tokens[consumed..consumed + small.n], head, false)?;
            consumed += small.n;
        }
        Ok(consumed)
    }
}

fn offset(s:Slice,bytes:usize)->Slice {Slice {byte_offset:s.byte_offset+bytes,..s}}

fn params<const N:usize>(words:[u32;N])->[u8;20] {
    assert!(N<=5);
    let mut bytes=[0;20];
    for (out,word) in bytes.chunks_exact_mut(4).zip(words) {out.copy_from_slice(&word.to_le_bytes());}
    bytes
}

fn unsupported()->io::Error {io::Error::other("Invalid blocked prefill layout")}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefill_embeddings_keep_live_rows_and_validate_the_table() {
        #[derive(Default)]
        struct Record(Vec<(Kernel,u32,u32,Vec<Slice>,Vec<u32>)>,usize);
        impl Encoder for Record {
            fn dispatch(&mut self, k:Kernel, groups:u32, threads:u32, bindings:&[Slice],
                inline:Option<(usize,&[u8])>) -> io::Result<()>
            {
                let (index,bytes)=inline.unwrap();
                assert_eq!(index,bindings.len());
                let ids=bytes.chunks_exact(4).map(|id|u32::from_le_bytes(id.try_into().unwrap())).collect();
                self.0.push((k,groups,threads,bindings.to_vec(),ids));
                Ok(())
            }
            fn buffer_barrier(&mut self)->io::Result<()> { self.1+=1; Ok(()) }
        }
        let table=Slice{buffer:1,byte_offset:128};
        let weights=Slice{buffer:2,byte_offset:64};
        let max=crate::qwen35::VOCABULARY as u32-1;
        let mut ids=vec![0;515];
        ids[255]=max;
        ids[256]=11;
        ids[514]=max;
        let w=Workspace::new(9,ids.len(),true);
        for norm in [Some(weights),None] {
            let mut r=Record::default();
            w.embed(&mut r,table,&ids,norm).unwrap();
            assert_eq!((r.0.len(),r.1),(3,1));
            for (i,(k,g,t,b,data)) in r.0.into_iter().enumerate() {
                let start=i*256;
                let tokens=&ids[start..ids.len().min(start+256)];
                assert_eq!(data,tokens);
                if norm.is_some() {
                    assert_eq!((k,g,t),(Kernel::PrefillEmbedNorm,tokens.len() as u32,256));
                    assert_eq!(b,[table,w.hidden.at(start),weights,w.norm.at(start)]);
                } else {
                    assert_eq!((k,g,t),(Kernel::PrefillEmbed,tokens.len() as u32*32,128));
                    assert_eq!(b,[table,w.hidden.at(start)]);
                }
            }
        }
        let mut r=Record::default();
        ids[514]=max+1;
        assert_eq!(w.embed(&mut r,table,&ids,None).unwrap_err().kind(),io::ErrorKind::InvalidInput);
        ids[514]=0;
        let overflow=Slice{byte_offset:usize::MAX,..table};
        assert_eq!(w.embed(&mut r,overflow,&ids,None).unwrap_err().kind(),io::ErrorKind::InvalidInput);
        assert!(r.0.is_empty());
    }

    #[cfg(feature="prefill-hybrid")]
    #[test]
    fn wide_hybrid_plan_fits_every_complete_tail_tile() {
        for width in [1024,2048,4096] {
            let p=Plan::new(9,true);
            let small=p.bytes();
            let p=p.with_wide_hybrid(width);
            assert_eq!(p.widths[0].n,512);
            assert!(p.has_wide_hybrid(width) && !p.has_wide_hybrid(width/2));
            assert_eq!(p.widest(),width);
            assert_eq!(p.bytes(),Workspace::new(9,width,true).len);
            assert!(p.bytes()>small);
            for n in (32..width).step_by(32) {
                assert!(Workspace::new(9,n,true).len<=p.bytes());
            }
        }
    }

    #[cfg(feature="prefill-hybrid")]
    #[test]
    fn only_the_fp16_route_widens_and_only_for_a_prompt_that_fills_the_wide_block() {
        assert_eq!(auto_width(50_000,false),1024);
        assert_eq!(auto_width(2048,true),1024);
        assert_eq!(auto_width(2049,true),2048);
        assert_eq!(auto_width(50_000,true),2048);
    }

    #[test]
    fn smaller_blocks_fit_the_reused_workspace_with_aligned_slices() {
        let p=Plan::new(9,false);
        for w in p.widths.into_iter().chain((32..512).step_by(32).map(|n| Workspace::new(9,n,false))) {
            assert_eq!(w.packed.buffer,9);
            assert_eq!(w.packed.byte_offset%256,0);
            assert_eq!(w.len,w.packed.byte_offset+HIDDEN*INTERMEDIATE/32*34);
            assert!(w.len<=Workspace::new(9,512,false).len);
        }
    }
}

#[cfg(test)]
mod alias_tests {
    use super::*;
    use std::ops::Range;

    fn extent(plane: Plane, n: usize) -> Range<usize> {
        plane.slice.byte_offset..plane.slice.byte_offset + plane.stride * 4 * n
    }

    fn disjoint(w: &Workspace, planes: &[Plane]) -> bool {
        let mut ranges: Vec<_> = planes.iter().map(|&p| extent(p, w.storage_n)).collect();
        ranges.push(w.packed.byte_offset..w.packed.byte_offset + HIDDEN * INTERMEDIATE / 32 * 34);
        ranges.sort_unstable_by_key(|r| r.start);
        ranges.iter().all(|r| r.start % 256 == 0 && r.end <= w.len)
            && ranges.windows(2).all(|p| p[0].end <= p[1].start)
    }

    fn mixers(w: &Workspace) -> bool {
        disjoint(w, &[w.hidden, w.norm, w.projected, w.qkv, w.z, w.alpha, w.beta, w.gates, w.mixed])
            && disjoint(w, &[w.hidden, w.norm, w.projected, w.qkv, w.key, w.value, w.mixed])
    }

    fn feed(w: &Workspace) -> bool {
        let concat = Plane { stride: 2 * HIDDEN, ..w.gate };
        disjoint(w, &[w.hidden, w.norm, concat, w.projected])
            && disjoint(w, &[w.projected, w.mixed, w.key, w.value, w.qkv])
    }

    fn ffn(w: &Workspace) -> bool {
        disjoint(w, &[w.hidden, w.norm, w.projected, w.gate, w.up])
    }

    #[test]
    fn mixer_planes_share_only_dead_ffn_storage_at_every_physical_width() {
        for wide in [false, true] {
            for n in std::iter::once(4).chain((32..=4096).step_by(32)) {
                let w = Workspace::new(9, n, wide);
                assert_eq!(w.qkv.slice, w.gate.slice);
                assert_eq!(w.mixed.slice, w.up.slice);
                assert!(mixers(&w) && ffn(&w) && feed(&w), "overlap at {n}, wide={wide}");
                assert!(extent(w.z, n).end <= extent(w.gate, n).end);
                assert!(extent(w.gates, n).end <= extent(w.up, n).end);
                let packed = HIDDEN * INTERMEDIATE / 32 * 34;
                assert_eq!(w.len, (3 * HIDDEN + 2 * INTERMEDIATE) * 4 * n + packed);
                #[cfg(feature = "sequences")]
                assert!(w.len >= crate::first_projection::CACHE_BYTES);

            }
        }
        let mut tail = Workspace::new(9, 32, true);
        let full = tail.len;
        for live in 16..32 {
            tail.n = live;
            assert_eq!(tail.len, full);
            assert!(mixers(&tail) && ffn(&tail) && feed(&tail));
        }
    }

    #[test]
    fn overlap_checker_rejects_mixer_and_ffn_planes_poisoned_with_live_aliases() {
        let mut w = Workspace::new(9, 2048, true);
        assert!(mixers(&w) && ffn(&w) && feed(&w));
        w.z.slice = w.qkv.slice;
        assert!(!mixers(&w));
        w.up.slice = w.gate.slice;
        assert!(!ffn(&w));
        w.key.slice = w.mixed.slice;
        assert!(!feed(&w));
    }
}
