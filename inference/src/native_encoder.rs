//! Apple Silicon implementation of the borrowed Metal encoder contract.
//! Allocation, pipeline compilation and command-buffer submission are separate.

use std::{ffi::c_void, io, ptr};
use crate::metal::{self, Encoder, Kernel, Slice};

#[repr(C)]
#[derive(Clone, Copy)]
struct Binding {
    buffer: *const c_void,
    offset: usize,
}

extern "C" {
    fn lwie_metal_dispatch(
        encoder: *const c_void, pipeline: *const c_void, groups: u32, threads: u32,
        bindings: *const Binding, count: usize, bytes: *const u8, length: usize,
    ) -> i32;
    fn lwie_metal_buffer_barrier(encoder: *const c_void);
    fn lwie_metal_library(
        device: *const c_void, source: *const u8, length: usize, error: *mut u8, capacity: usize,
    ) -> *const c_void;
    fn lwie_metal_pipeline(
        device: *const c_void, library: *const c_void, name: *const u8, length: usize,
        threads: u32, error: *mut u8, capacity: usize,
    ) -> *const c_void;
    fn lwie_metal_release(object: *const c_void);
}

const PIPELINE_SPECS: &[(&str, &str, u32)] = &[
    (metal::Q8_MATVEC_ENTRY, metal::Q8_MATVEC_SOURCE, 128),
    (metal::ATTENTION_INPUTS_ENTRY, metal::ATTENTION_INPUTS_SOURCE, 32),
    (metal::ATTENTION_STEP_ENTRY, metal::ATTENTION_STEP_SOURCE, 128),
    (metal::CONV_STEP_ENTRY, metal::CONV_STEP_SOURCE, 128),
    (metal::DELTA_INPUTS_ENTRY, metal::DELTA_INPUTS_SOURCE, 32),
    (metal::DELTA_STEP_ENTRY, metal::DELTA_STEP_SOURCE, 128),
    (metal::DELTA_OUTPUT_ENTRY, metal::DELTA_OUTPUT_SOURCE, 32),
    (metal::RESIDUAL_RMS_ENTRY, metal::RESIDUAL_RMS_SOURCE, crate::residual_rms::THREADS),
    (metal::FFN_GATE_UP_ENTRY, metal::FFN_GATE_UP_SOURCE, 128),
    (metal::EMBEDDING_ENTRY, metal::EMBEDDING_SOURCE, 128),
    (metal::ARGMAX_TILES_ENTRY, metal::ARGMAX_SOURCE, 128),
    (metal::ARGMAX_FINAL_ENTRY, "", 128), // Both entries share the same source.
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_q8_two", metal::Q8_BATCH_SOURCE, 128),
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_q8_four", "", 128),
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_ffn_two", "", 128),
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_ffn_four", "", 128),
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_batch_state_copy", "", 128),
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_q8_eight", "", 128),
    #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
    ("lwie_ffn_eight", "", 128),
    #[cfg(feature = "vocab-prune")]
    ("lwie_vocab_norm", include_str!("vocab_prune.metal"), 128),
    #[cfg(feature = "vocab-prune")]
    ("lwie_vocab_high", "", 128),
    #[cfg(feature = "vocab-prune")]
    ("lwie_vocab_seed_tile", "", 128),
    #[cfg(feature = "vocab-prune")]
    ("lwie_vocab_seed_all", "", 128),
    #[cfg(feature = "vocab-prune")]
    ("lwie_vocab_exact_seed", "", 128),
    #[cfg(feature = "vocab-prune")]
    ("lwie_vocab_exact_kept", "", 128),
    #[cfg(feature = "ffn-down-tile")]
    ("lwie_ffn_down_tile", include_str!("ffn_down_tile.metal"), 128),
    #[cfg(feature = "kv-shared")]
    ("lwie_attention_shared", include_str!("attention_shared.metal"), 128),
    #[cfg(feature = "recurrent-gates-fused")]
    ("lwie_recurrent_gate_pair", include_str!("recurrent_gate_pair.metal"), 128),
    #[cfg(feature = "kv-fp16")]
    ("lwie_pack_kv_f16", include_str!("attention_fp16.metal"), 128),
    #[cfg(feature = "kv-fp16")]
    ("lwie_attention_step_f16", "", 128),
    #[cfg(feature = "kv-fp16")]
    ("lwie_attention_shared_f16", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_pack", include_str!("prefill.metal"), 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_tile_packed", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_activate", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_conv", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_delta_inputs", "", 32),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_delta_step", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_delta_output", "", 32),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_attention_inputs", "", 32),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_keys", "", 32),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_attention", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_attention_half", "", 128),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_rms", "", 256),
    #[cfg(feature = "prefill-blocked")]
    ("lwie_prefill_tile_wide", "", 128),
    #[cfg(feature="prefill-blocked")]
    ("lwie_prefill_attention_pair", "", 128),
    #[cfg(feature="prefill-blocked")]
    ("lwie_prefill_attention_pair_half", "", 128),
    #[cfg(feature="prefill-hybrid")]
    ("lwie_prefill_tile_interleaved", "", 128),
    #[cfg(feature="prefill-blocked")]
    ("lwie_prefill_cache_live", "", 128),
    // Keep the chunked readers last; CHUNKED_PIPELINES counts them.
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_chunks", include_str!("attention_chunked.metal"), 128),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_chunks_f16", "", 128),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_merge", "", 64),
];

const CHUNKED_PIPELINES: usize = if cfg!(feature = "attention-chunked") { 3 } else { 0 };

#[cfg(feature = "vocab-prune")]
const VOCAB_PIPELINE_BASE: usize = if cfg!(any(feature = "batch-verify", feature = "prefill-blocked")) { 19 } else { 12 };

fn pipeline_index(kernel: Kernel) -> usize {
    let _standard_len = PIPELINE_SPECS.len() - CHUNKED_PIPELINES - 16 * usize::from(cfg!(feature = "prefill-blocked")) - usize::from(cfg!(feature="prefill-hybrid"));
    let _optional_cache_pipelines = 3 * usize::from(cfg!(feature = "kv-fp16"));
    match kernel {
        Kernel::Q8MatVec => 0,
        Kernel::PrepareHeads => 1,
        Kernel::Attention => 2,
        Kernel::Convolution => 3,
        Kernel::DeltaInputs => 4,
        Kernel::DeltaStep => 5,
        Kernel::DeltaOutput => 6,
        Kernel::ResidualRms => 7,
        Kernel::FfnGateUp => 8,
        Kernel::Embedding => 9,
        Kernel::ArgmaxTiles => 10,
        Kernel::ArgmaxFinal => 11,
        #[cfg(feature = "batch-verify")]
        Kernel::Q8Two => 12,
        #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
        Kernel::Q8Four => 13,
        #[cfg(feature = "batch-verify")]
        Kernel::FfnTwo => 14,
        #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
        Kernel::FfnFour => 15,
        #[cfg(feature = "batch-verify")]
        Kernel::BatchStateCopy => 16,
        #[cfg(feature = "batch-verify")]
        Kernel::Q8Eight => 17,
        #[cfg(feature = "batch-verify")]
        Kernel::FfnEight => 18,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillPack => _standard_len,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillTile => _standard_len + 1,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillActivate => _standard_len + 2,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillConv => _standard_len + 3,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillDeltaInputs => _standard_len + 4,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillDeltaStep => _standard_len + 5,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillDeltaOutput => _standard_len + 6,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillPrepare => _standard_len + 7,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillKeys => _standard_len + 8,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillAttention => _standard_len + 9,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillAttentionHalf => _standard_len + 10,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillRms => _standard_len + 11,
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillTileWide => _standard_len + 12,
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillAttentionPair => _standard_len + 13,
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillAttentionPairHalf => _standard_len + 14,
        #[cfg(feature="prefill-hybrid")]
        Kernel::PrefillTileInterleaved => _standard_len + 15,
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillCacheLive => PIPELINE_SPECS.len()-1-CHUNKED_PIPELINES,
        #[cfg(feature="prefill-fp16")]
        Kernel::PrefillHalfWeight | Kernel::PrefillHalfProjection | Kernel::PrefillHalfInput | Kernel::PrefillHalfTile64 | Kernel::PrefillHalfTile128x32 | Kernel::PrefillHalfDeltaTwo =>
            unreachable!("FP16 prefill uses a separate Metal library"),
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabNorm => VOCAB_PIPELINE_BASE,
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabHigh => VOCAB_PIPELINE_BASE + 1,
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabSeedTile => VOCAB_PIPELINE_BASE + 2,
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabSeedAll => VOCAB_PIPELINE_BASE + 3,
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabExactSeed => VOCAB_PIPELINE_BASE + 4,
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabExactKept => VOCAB_PIPELINE_BASE + 5,
        #[cfg(feature = "ffn-down-tile")]
        Kernel::FfnDownTile => _standard_len - 1 - usize::from(cfg!(feature = "kv-shared")) - usize::from(cfg!(feature = "recurrent-gates-fused")) - _optional_cache_pipelines,
        #[cfg(feature = "kv-shared")]
        Kernel::AttentionShared => _standard_len - 1 - usize::from(cfg!(feature = "recurrent-gates-fused")) - _optional_cache_pipelines,
        #[cfg(feature = "recurrent-gates-fused")]
        Kernel::RecurrentGatePair => _standard_len - 1 - _optional_cache_pipelines,
        #[cfg(feature = "kv-fp16")]
        Kernel::PackKvF16 => _standard_len - 3,
        #[cfg(feature = "kv-fp16")]
        Kernel::AttentionF16 => _standard_len - 2,
        #[cfg(feature = "kv-fp16")]
        Kernel::AttentionSharedF16 => _standard_len - 1,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunks => PIPELINE_SPECS.len() - 3,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksF16 => PIPELINE_SPECS.len() - 2,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionMerge => PIPELINE_SPECS.len() - 1,
    }
}

pub(crate) struct OwnedMetal(pub(crate) *const c_void);

impl Drop for OwnedMetal {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { lwie_metal_release(self.0) };
        }
    }
}

pub(crate) struct Pipelines {
    states: [OwnedMetal; PIPELINE_SPECS.len()],
    #[cfg(feature="prefill-fp16")]
    half: Option<[OwnedMetal;6]>,
    #[cfg(feature="prefill-fp16")]
    half_checked:bool,
}

impl Pipelines {
    /// Compile one library and cache all pipelines before encoding any tokens.
    ///
    /// # Safety
    /// The caller must pass a live MTLDevice for the duration of this call.
    pub(crate) unsafe fn compile(device: *const c_void) -> io::Result<Self> {
        if device.is_null() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Missing Metal device"));
        }
        let mut source = String::new();
        if cfg!(feature = "split-ffn") {
            source.push_str("#define LWIE_SPLIT_FFN 1\n");
        }
        if cfg!(feature = "attention-chunked") {
            source.push_str(&format!("#define LWIE_ATTENTION_CHUNK {}\n", metal::ATTENTION_CHUNK));
        }
        for &(_, code, _) in PIPELINE_SPECS {
            source.push_str(code);
            source.push('\n');
        }
        let mut error = [0_u8; 1024];
        let library = OwnedMetal(unsafe {
            lwie_metal_library(device, source.as_ptr(), source.len(), error.as_mut_ptr(), error.len())
        });
        if library.0.is_null() {
            return Err(setup_error("Metal library", &error));
        }

        let mut states = std::array::from_fn(|_| OwnedMetal(ptr::null()));
        for (index, (name, _, threads)) in PIPELINE_SPECS.iter().copied().enumerate() {
            error.fill(0);
            let handle = unsafe {
                lwie_metal_pipeline(
                    device, library.0, name.as_ptr(), name.len(), threads,
                    error.as_mut_ptr(), error.len(),
                )
            };
            if handle.is_null() {
                return Err(setup_error(name, &error));
            }
            states[index] = OwnedMetal(handle);
        }
        Ok(Self {
            states,
            #[cfg(feature="prefill-fp16")]
            half: None,
            #[cfg(feature="prefill-fp16")]
            half_checked:false,
        })
    }

    #[cfg(feature="prefill-fp16")]
    unsafe fn compile_half(device: *const c_void) -> Option<[OwnedMetal;6]> {
        // Metal TensorOps is optional. Do not make the baseline library
        // depend on these headers, even when this Cargo feature is enabled.
        let source=include_str!("prefill_half.metal");
        let mut error=[0u8;1024];
        let lib=OwnedMetal(unsafe {lwie_metal_library(device,source.as_ptr(),source.len(),error.as_mut_ptr(),error.len())});
        if lib.0.is_null() {return None;}
        let mut result=std::array::from_fn(|_|OwnedMetal(ptr::null()));
        for (i,name) in ["lwie_prefill_half_weight","lwie_prefill_half_projection","lwie_prefill_half_input","lwie_prefill_half_tile64","lwie_prefill_half_tile128x32","lwie_prefill_half_delta_two"].iter().enumerate() {
            let pipeline=OwnedMetal(unsafe {
                lwie_metal_pipeline(device,lib.0,name.as_ptr(),name.len(),if i==3 {64} else {128},error.as_mut_ptr(),error.len())
            });
            if pipeline.0.is_null() {return None;}
            result[i]=pipeline;
        }
        Some(result)
    }

    #[cfg(feature="prefill-fp16")]
    pub(crate) unsafe fn try_enable_half_prefill(&mut self,device:*const c_void) {
        if !self.half_checked {
            self.half=unsafe {Self::compile_half(device)};
            self.half_checked=true;
        }
    }

    #[cfg(feature="prefill-fp16")]
    pub(crate) fn supports_half_prefill(&self)->bool { self.half.is_some() }

    fn get(&self, kernel: Kernel) -> *const c_void {
        #[cfg(feature="prefill-fp16")]
        if let Some(i)=match kernel {
            Kernel::PrefillHalfWeight=>Some(0),
            Kernel::PrefillHalfProjection=>Some(1),
            Kernel::PrefillHalfInput=>Some(2),
            Kernel::PrefillHalfTile64=>Some(3),
            Kernel::PrefillHalfTile128x32=>Some(4),
            Kernel::PrefillHalfDeltaTwo=>Some(5),
            _=>None,
        } {return self.half.as_ref().map_or(ptr::null(),|p|p[i].0);}
        self.states[pipeline_index(kernel)].0
    }
}

pub(crate) fn setup_error(stage: &str, buffer: &[u8]) -> io::Error {
    let end = buffer.iter().position(|&byte| byte == 0).unwrap_or(buffer.len());
    let message = String::from_utf8_lossy(&buffer[..end]);
    io::Error::other(format!("{stage}: {message}"))
}

pub(crate) struct MetalEncoder<'a> {
    encoder: *const c_void,
    pipelines: &'a Pipelines,
    buffers: &'a [*const c_void],
}

impl<'a> MetalEncoder<'a> {
    /// # Safety
    /// The caller must exclusively own an active compute encoder and keep all
    /// typed Metal objects alive until encoding ends. The command buffer must
    /// retain referenced resources through completion, or the caller must.
    /// Only dispatch validated schedules: each range must cover the shader's
    /// access, have suitable alignment and obey the shader's aliasing rules.
    pub(crate) unsafe fn new(
        encoder: *const c_void, pipelines: &'a Pipelines, buffers: &'a [*const c_void],
    ) -> io::Result<Self> {
        if encoder.is_null() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Missing Metal encoder"));
        }
        Ok(Self { encoder, pipelines, buffers })
    }
}

impl Encoder for MetalEncoder<'_> {
    fn dispatch(
        &mut self, kernel: Kernel, threadgroups: u32, threads_per_group: u32,
        buffers: &[Slice], inline: Option<(usize, &[u8])>,
    ) -> io::Result<()> {
        // Current kernels take at most six buffers; no allocation per dispatch.
        let mut bindings = [Binding { buffer: ptr::null(), offset: 0 }; 6];
        let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid Metal binding");
        if buffers.len() > bindings.len() {
            return Err(invalid());
        }
        for (binding, slice) in bindings.iter_mut().zip(buffers) {
            *binding = Binding {
                buffer: *self.buffers.get(slice.buffer).ok_or_else(invalid)?,
                offset: slice.byte_offset,
            };
        }
        let (bytes, length) = match inline {
            None => (ptr::null(), 0),
            Some((index, data)) if index == buffers.len() && matches!(data.len(), 4 | 8 | 16 | 20) =>
                (data.as_ptr(), data.len()),
            Some(_) => return Err(invalid()),
        };

        // Metal synchronously copies the inline bytes; both stack arrays stay
        // live for the call. Object and range validity is the caller's invariant.
        let status = unsafe {
            lwie_metal_dispatch(
                self.encoder, self.pipelines.get(kernel), threadgroups, threads_per_group,
                bindings.as_ptr(), buffers.len(), bytes, length,
            )
        };
        match status {
            0 => Ok(()),
            1 => Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid Metal pipeline geometry")),
            2 => Err(invalid()),
            _ => Err(io::Error::other("Unexpected Metal bridge status")),
        }
    }

    fn buffer_barrier(&mut self) -> io::Result<()> {
        // Encodes a GPU-side dependency without committing or waiting.
        unsafe { lwie_metal_buffer_barrier(self.encoder) };
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn optional_kernels_map_to_their_own_pipelines() {
        let name = |kernel| PIPELINE_SPECS[pipeline_index(kernel)].0;
        assert_eq!(name(Kernel::Attention), metal::ATTENTION_STEP_ENTRY);
        assert_eq!(name(Kernel::ArgmaxFinal), metal::ARGMAX_FINAL_ENTRY);
        #[cfg(feature = "kv-shared")]
        assert_eq!(name(Kernel::AttentionShared), "lwie_attention_shared");
        #[cfg(feature = "kv-fp16")]
        {
            assert_eq!(name(Kernel::PackKvF16), "lwie_pack_kv_f16");
            assert_eq!(name(Kernel::AttentionF16), "lwie_attention_step_f16");
            assert_eq!(name(Kernel::AttentionSharedF16), "lwie_attention_shared_f16");
        }
        #[cfg(feature = "ffn-down-tile")]
        assert_eq!(name(Kernel::FfnDownTile), "lwie_ffn_down_tile");
        #[cfg(feature = "recurrent-gates-fused")]
        assert_eq!(name(Kernel::RecurrentGatePair), "lwie_recurrent_gate_pair");
        #[cfg(feature = "prefill-blocked")]
        {
            assert_eq!(name(Kernel::PrefillPack), "lwie_prefill_pack");
            assert_eq!(name(Kernel::PrefillAttentionPairHalf), "lwie_prefill_attention_pair_half");
            assert_eq!(name(Kernel::PrefillCacheLive), "lwie_prefill_cache_live");
        }
        #[cfg(feature = "prefill-hybrid")]
        assert_eq!(name(Kernel::PrefillTileInterleaved), "lwie_prefill_tile_interleaved");
        #[cfg(feature = "attention-chunked")]
        {
            assert_eq!(name(Kernel::AttentionChunks), "lwie_attention_chunks");
            assert_eq!(name(Kernel::AttentionChunksF16), "lwie_attention_chunks_f16");
            assert_eq!(name(Kernel::AttentionMerge), "lwie_attention_merge");
        }
    }
}
