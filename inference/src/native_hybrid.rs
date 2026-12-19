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

struct HybridEncoder<'a> {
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
    attention: crate::attention_dispatch::PrefillAttention,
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

impl Encoder for HybridEncoder<'_> {
    fn dispatch(&mut self,kernel:Kernel,groups:u32,threads:u32,bindings:&[Slice],
                inline:Option<(usize,&[u8])>) -> io::Result<()> {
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
            if let Some((block,groups,params))=block_attention(self.attention,kernel,groups,inline) {
                return self.encoder()?.dispatch(block,groups,threads,bindings,Some((4,&params)));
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
                if let Some((w,x))=self.half_slots.filter(|_|use_fp16(m,k,n)) {
                    let (source,layout)=self.weight.take().ok_or_else(||io::Error::other("Missing FP16 prefill weights"))?;
                    let param=|v:[u32;4]|v.map(u32::to_le_bytes).concat();
                    let xs=word(p.1,2);
                    let enc=&mut self.encoder()?;
                    enc.dispatch(Kernel::PrefillHalfWeight,m*k/512,128,&[source,w],Some((2,&param([m,k/32,layout,0]))))?;
                    enc.dispatch(Kernel::PrefillHalfInput,n*k/512,128,&[bindings[1],x],Some((2,&param([k,xs,0,0]))))?;
                    enc.buffer_barrier()?;
                    let mut args=[0u8;20];
                    args.copy_from_slice(p.1);
                    args[8..12].copy_from_slice(&k.to_le_bytes());
                    let (tile,rows,positions,workers)=if n%64==0 {
                        (Kernel::PrefillHalfTile64,64,64,64)
                    } else if m%128==0 {
                        (Kernel::PrefillHalfTile128x32,128,32,128)
                    } else {
                        (Kernel::PrefillHalfProjection,64,32,128)
                    };
                    return enc.dispatch(tile,m/rows*(n/positions),workers,&[w,x,bindings[2]],Some((3,&args)));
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
    #[cfg(feature="prefill-fp16")]
    const W:usize=4096*12288*2;
    #[cfg(feature="prefill-fp16")]
    const X:usize=1024*12288*2;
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
        let bytes=model.resident_bytes+model.blocked_prefill.as_ref().map_or(0,|p|p.plan.bytes() as u64)+(W+X+dense.len()*4) as u64;
        if rec!=0 && bytes>rec {return Err(io::Error::other("FP16 staging exceeds the Metal working set"));}
        for size in [W,X] {
            extras.push(object(unsafe{lwie_metal_shared_buffer(model.device.0,size)},"Cannot allocate FP16 staging buffer")?);
        }
        let base=handles.len();
        handles.extend(extras.iter().map(|b|b.0));
        half_slots=Some((Slice{buffer:base,byte_offset:0},Slice{buffer:base+1,byte_offset:0}));
    }
    let mut encoder=HybridEncoder {
        queue:&model.queue,pending:Some(Pending::begin(&model.queue)?),pipelines:&model.pipelines,
        handles:&handles,
        weight:None,dense,
        #[cfg(feature="prefill-fp16")]
        half_slots,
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
    encoder.pending.take().ok_or_else(||io::Error::other("Missing hybrid command"))?.finish()
}

#[cfg(all(test,feature="prefill-fp16"))]
mod block_attention_tests {
    use super::*;
    use crate::attention_dispatch::PrefillAttention;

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
