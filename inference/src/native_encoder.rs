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
    #[cfg(feature="prefill-blocked")]
    ("lwie_prefill_embed", "", 128),
    #[cfg(feature="prefill-blocked")]
    ("lwie_prefill_embed_norm", "", 256),
    // Appended groups, each with its own base after BASE_LEN: first the
    // chunked attention readers.
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_chunks", include_str!("attention_chunked.metal"), 128),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_chunks_f16", "", 128),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_merge", "", 64),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_chunks_split", "", 128),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_chunks_split_f16", "", 128),
    #[cfg(feature = "attention-chunked")]
    ("lwie_attention_merge_split", "", 64),
    #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
    ("lwie_attention_chunks_split_f16_pair", "", 128),
    #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
    ("lwie_attention_merge_split_pair", "", 64),

    // Exact multi-position projections: one group, layout-major, then width.
    // Pipelines::compile appends their template instantiations to the source.
    #[cfg(feature = "speculative")]
    ("lwie_spec_rows_2", metal::SPEC_SOURCE, crate::spec_q8::SHAPES[0][0].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_rows_4", "", crate::spec_q8::SHAPES[0][1].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_rows_8", "", crate::spec_q8::SHAPES[0][2].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_rows_16", "", crate::spec_q8::SHAPES[0][3].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_gate_up_2", "", crate::spec_q8::SHAPES[1][0].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_gate_up_4", "", crate::spec_q8::SHAPES[1][1].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_gate_up_8", "", crate::spec_q8::SHAPES[1][2].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_gate_up_16", "", crate::spec_q8::SHAPES[1][3].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_down_2", "", crate::spec_q8::SHAPES[2][0].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_down_4", "", crate::spec_q8::SHAPES[2][1].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_down_8", "", crate::spec_q8::SHAPES[2][2].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_down_16", "", crate::spec_q8::SHAPES[2][3].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_vocab_2", "", crate::spec_q8::SHAPES[3][0].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_vocab_4", "", crate::spec_q8::SHAPES[3][1].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_vocab_8", "", crate::spec_q8::SHAPES[3][2].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_vocab_16", "", crate::spec_q8::SHAPES[3][3].threads()),
    #[cfg(feature = "speculative")]
    ("lwie_spec_copy", "", 256),
    #[cfg(feature = "speculative")]
    ("lwie_first_load", include_str!("first_projection.metal"), 128),
    #[cfg(feature = "speculative")]
    ("lwie_first_store", "", 128),
    #[cfg(feature = "speculative")]
    ("lwie_spec_rank_pair", "", 32),
    #[cfg(feature = "speculative")]
    ("lwie_pair_high", include_str!("vocab_pair.metal"), crate::speculate::PAIR_HIGH_THREADS),
    #[cfg(feature = "speculative")]
    ("lwie_pair_seed", "", 64),
    #[cfg(feature = "speculative")]
    ("lwie_pair_exact", "", 128),

    #[cfg(feature = "sequences")]
    ("lwie_spec_conv_verify", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_spec_ring_commit", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_spec_delta_verify", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_spec_delta_commit", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_four_high", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_verdict_seed", "", 32),
    #[cfg(feature = "sequences")]
    ("lwie_four_exact", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_eight_high", "", 128),
    #[cfg(feature = "sequences")]
    ("lwie_eight_exact", "", 128),

    // The MTP head: an embedding whose token ID is on the GPU, a row copy.
    #[cfg(feature = "mtp")]
    ("lwie_mtp_embed", include_str!("mtp.metal"), 128),
    #[cfg(feature = "mtp")]
    ("lwie_mtp_copy", "", 128),
    #[cfg(feature = "mtp")]
    ("lwie_mtp_prefill_input", "", 256),
    #[cfg(feature = "mtp")]
    ("lwie_mtp_map", "", 32),

    // The sampler's exact top candidates; the source follows vocab_prune.metal.
    #[cfg(feature = "sampling")]
    ("lwie_top_rank", include_str!("select_top.metal"), 1024),
    #[cfg(feature = "sampling")]
    ("lwie_top_exact_seed", "", 128),
    #[cfg(feature = "sampling")]
    ("lwie_top_cutoff", "", 128),
    #[cfg(feature = "sampling")]
    ("lwie_top_exact_kept", "", 128),
    #[cfg(feature = "sampling")]
    ("lwie_top_compact", "", 256),
];

/// Pipelines of the appended groups, in table order.
const CHUNKED_PIPELINES: usize = if cfg!(feature = "attention-chunked") { 6 } else { 0 }
    + if cfg!(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16")) { 2 } else { 0 };
const SPEC_PIPELINES: usize = if cfg!(feature = "speculative") { 23 } else { 0 }
    + if cfg!(feature = "sequences") { 9 } else { 0 };
const MTP_PIPELINES: usize = if cfg!(feature = "mtp") { 4 } else { 0 };
const SAMPLE_PIPELINES: usize = if cfg!(feature = "sampling") { 5 } else { 0 };
/// The table up to the appended groups, which the older offsets count from.
const BASE_LEN: usize = PIPELINE_SPECS.len() - CHUNKED_PIPELINES - SPEC_PIPELINES - MTP_PIPELINES - SAMPLE_PIPELINES;

#[cfg(feature = "attention-chunked")]
const CHUNKED_PIPELINE_BASE: usize = BASE_LEN;
#[cfg(feature = "speculative")]
const SPEC_PIPELINE_BASE: usize = BASE_LEN + CHUNKED_PIPELINES;
#[cfg(feature = "mtp")]
const MTP_PIPELINE_BASE: usize = BASE_LEN + CHUNKED_PIPELINES + SPEC_PIPELINES;
#[cfg(feature = "sampling")]
const SAMPLE_PIPELINE_BASE: usize = BASE_LEN + CHUNKED_PIPELINES + SPEC_PIPELINES + MTP_PIPELINES;

#[cfg(feature = "vocab-prune")]
const VOCAB_PIPELINE_BASE: usize = if cfg!(any(feature = "batch-verify", feature = "prefill-blocked")) { 19 } else { 12 };

fn pipeline_index(kernel: Kernel) -> usize {
    let _standard_len = BASE_LEN - 18 * usize::from(cfg!(feature = "prefill-blocked")) - usize::from(cfg!(feature="prefill-hybrid"));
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
        Kernel::PrefillCacheLive => BASE_LEN-3,
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillEmbed => BASE_LEN-2,
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillEmbedNorm => BASE_LEN-1,
        #[cfg(feature="prefill-fp16")]
        Kernel::PrefillHalfWeight | Kernel::PrefillHalfProjection | Kernel::PrefillHalfInput | Kernel::PrefillHalfUp | Kernel::PrefillHalfTile64 | Kernel::PrefillHalfTile128x32 | Kernel::PrefillHalfDeltaTwo
            | Kernel::PrefillAttentionBlock | Kernel::PrefillAttentionBlockHalf
            | Kernel::PrefillAttentionBlockHalfHeadMajor =>
            unreachable!("FP16 prefill uses a separate Metal library"),
        #[cfg(feature = "attention-matrix")]
        Kernel::AttentionMatrix8 | Kernel::AttentionMatrix16 | Kernel::AttentionMatrix32 | Kernel::AttentionMatrixMerge =>
            unreachable!("The matrix attention reader uses a separate Metal library"),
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
        Kernel::AttentionChunks => CHUNKED_PIPELINE_BASE,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksF16 => CHUNKED_PIPELINE_BASE + 1,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionMerge => CHUNKED_PIPELINE_BASE + 2,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksSplit => CHUNKED_PIPELINE_BASE + 3,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksSplitF16 => CHUNKED_PIPELINE_BASE + 4,
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionMergeSplit => CHUNKED_PIPELINE_BASE + 5,
        #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
        Kernel::AttentionChunksSplitF16Pair => CHUNKED_PIPELINE_BASE + 6,
        #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
        Kernel::AttentionMergeSplitPair => CHUNKED_PIPELINE_BASE + 7,
        #[cfg(feature = "speculative")]
        Kernel::Spec(layout, width) => SPEC_PIPELINE_BASE + layout.index() * 4 + width.index(),
        #[cfg(feature = "speculative")]
        Kernel::SpecCopy => SPEC_PIPELINE_BASE + 16,
        #[cfg(feature = "speculative")]
        Kernel::SpecRankPair => SPEC_PIPELINE_BASE + 19,
        #[cfg(feature = "speculative")]
        Kernel::PairHigh => SPEC_PIPELINE_BASE + 20,
        #[cfg(feature = "speculative")]
        Kernel::PairSeed => SPEC_PIPELINE_BASE + 21,
        #[cfg(feature = "speculative")]
        Kernel::PairExact => SPEC_PIPELINE_BASE + 22,
        #[cfg(feature = "sequences")]
        Kernel::SpecConvVerify => SPEC_PIPELINE_BASE + 23,
        #[cfg(feature = "sequences")]
        Kernel::SpecRingCommit => SPEC_PIPELINE_BASE + 24,
        #[cfg(feature = "sequences")]
        Kernel::SpecDeltaVerify => SPEC_PIPELINE_BASE + 25,
        #[cfg(feature = "sequences")]
        Kernel::SpecDeltaCommit => SPEC_PIPELINE_BASE + 26,
        #[cfg(feature = "sequences")]
        Kernel::FourHigh => SPEC_PIPELINE_BASE + 27,
        #[cfg(feature = "sequences")]
        Kernel::VerdictSeed => SPEC_PIPELINE_BASE + 28,
        #[cfg(feature = "sequences")]
        Kernel::FourExact => SPEC_PIPELINE_BASE + 29,
        #[cfg(feature = "sequences")]
        Kernel::EightHigh => SPEC_PIPELINE_BASE + 30,
        #[cfg(feature = "sequences")]
        Kernel::EightExact => SPEC_PIPELINE_BASE + 31,
        #[cfg(feature = "speculative")]
        Kernel::FirstProjectionLoad => SPEC_PIPELINE_BASE + 17,
        #[cfg(feature = "speculative")]
        Kernel::FirstProjectionStore => SPEC_PIPELINE_BASE + 18,
        #[cfg(feature = "mtp")]
        Kernel::MtpEmbed => MTP_PIPELINE_BASE,
        #[cfg(feature = "mtp")]
        Kernel::MtpCopy => MTP_PIPELINE_BASE + 1,
        #[cfg(feature = "mtp")]
        Kernel::MtpPrefillInput => MTP_PIPELINE_BASE + 2,
        #[cfg(feature = "sampling")]
        Kernel::TopRank => SAMPLE_PIPELINE_BASE,
        #[cfg(feature = "sampling")]
        Kernel::TopExactSeed => SAMPLE_PIPELINE_BASE + 1,
        #[cfg(feature = "sampling")]
        Kernel::TopCutoff => SAMPLE_PIPELINE_BASE + 2,
        #[cfg(feature = "sampling")]
        Kernel::TopExactKept => SAMPLE_PIPELINE_BASE + 3,
        #[cfg(feature = "sampling")]
        Kernel::TopCompact => SAMPLE_PIPELINE_BASE + 4,
        #[cfg(feature = "mtp")]
        Kernel::MtpMap => MTP_PIPELINE_BASE + 3,
    }
}

/// The Metal entry point each kernel names, for checking `pipeline_index`.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn entry(kernel: Kernel) -> &'static str {
    match kernel {
        Kernel::Q8MatVec => metal::Q8_MATVEC_ENTRY,
        Kernel::PrepareHeads => metal::ATTENTION_INPUTS_ENTRY,
        Kernel::Attention => metal::ATTENTION_STEP_ENTRY,
        Kernel::Convolution => metal::CONV_STEP_ENTRY,
        Kernel::DeltaInputs => metal::DELTA_INPUTS_ENTRY,
        Kernel::DeltaStep => metal::DELTA_STEP_ENTRY,
        Kernel::DeltaOutput => metal::DELTA_OUTPUT_ENTRY,
        Kernel::ResidualRms => metal::RESIDUAL_RMS_ENTRY,
        Kernel::FfnGateUp => metal::FFN_GATE_UP_ENTRY,
        Kernel::Embedding => metal::EMBEDDING_ENTRY,
        Kernel::ArgmaxTiles => metal::ARGMAX_TILES_ENTRY,
        Kernel::ArgmaxFinal => metal::ARGMAX_FINAL_ENTRY,
        #[cfg(feature = "batch-verify")]
        Kernel::Q8Two => "lwie_q8_two",
        #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
        Kernel::Q8Four => "lwie_q8_four",
        #[cfg(feature = "batch-verify")]
        Kernel::FfnTwo => "lwie_ffn_two",
        #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
        Kernel::FfnFour => "lwie_ffn_four",
        #[cfg(feature = "batch-verify")]
        Kernel::BatchStateCopy => "lwie_batch_state_copy",
        #[cfg(feature = "batch-verify")]
        Kernel::Q8Eight => "lwie_q8_eight",
        #[cfg(feature = "batch-verify")]
        Kernel::FfnEight => "lwie_ffn_eight",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillPack => "lwie_prefill_pack",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillTile => "lwie_prefill_tile_packed",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillActivate => "lwie_prefill_activate",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillConv => "lwie_prefill_conv",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillDeltaInputs => "lwie_prefill_delta_inputs",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillDeltaStep => "lwie_prefill_delta_step",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillDeltaOutput => "lwie_prefill_delta_output",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillPrepare => "lwie_prefill_attention_inputs",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillKeys => "lwie_prefill_keys",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillAttention => "lwie_prefill_attention",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillAttentionHalf => "lwie_prefill_attention_half",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillRms => "lwie_prefill_rms",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillTileWide => "lwie_prefill_tile_wide",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillAttentionPair => "lwie_prefill_attention_pair",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillAttentionPairHalf => "lwie_prefill_attention_pair_half",
        #[cfg(feature = "prefill-hybrid")]
        Kernel::PrefillTileInterleaved => "lwie_prefill_tile_interleaved",
        #[cfg(feature = "prefill-blocked")]
        Kernel::PrefillCacheLive => "lwie_prefill_cache_live",
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillEmbed => "lwie_prefill_embed",
        #[cfg(feature="prefill-blocked")]
        Kernel::PrefillEmbedNorm => "lwie_prefill_embed_norm",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillHalfWeight => "lwie_prefill_half_weight",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillHalfProjection => "lwie_prefill_half_projection",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillHalfInput => "lwie_prefill_half_input",
        #[cfg(feature="prefill-fp16")]
        Kernel::PrefillHalfUp => "lwie_prefill_half_up",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillHalfTile64 => "lwie_prefill_half_tile64",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillHalfTile128x32 => "lwie_prefill_half_tile128x32",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillHalfDeltaTwo => "lwie_prefill_half_delta_two",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillAttentionBlock => "lwie_prefill_attention_block",
        #[cfg(feature = "prefill-fp16")]
        Kernel::PrefillAttentionBlockHalf => "lwie_prefill_attention_block_half",
        #[cfg(feature="prefill-fp16")]
        Kernel::PrefillAttentionBlockHalfHeadMajor => "lwie_prefill_attention_block_half_head_major",
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabNorm => "lwie_vocab_norm",
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabHigh => "lwie_vocab_high",
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabSeedTile => "lwie_vocab_seed_tile",
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabSeedAll => "lwie_vocab_seed_all",
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabExactSeed => "lwie_vocab_exact_seed",
        #[cfg(feature = "vocab-prune")]
        Kernel::VocabExactKept => "lwie_vocab_exact_kept",
        #[cfg(feature = "ffn-down-tile")]
        Kernel::FfnDownTile => "lwie_ffn_down_tile",
        #[cfg(feature = "kv-shared")]
        Kernel::AttentionShared => "lwie_attention_shared",
        #[cfg(feature = "recurrent-gates-fused")]
        Kernel::RecurrentGatePair => "lwie_recurrent_gate_pair",
        #[cfg(feature = "kv-fp16")]
        Kernel::PackKvF16 => "lwie_pack_kv_f16",
        #[cfg(feature = "kv-fp16")]
        Kernel::AttentionF16 => "lwie_attention_step_f16",
        #[cfg(feature = "kv-fp16")]
        Kernel::AttentionSharedF16 => "lwie_attention_shared_f16",
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunks => "lwie_attention_chunks",
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksF16 => "lwie_attention_chunks_f16",
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionMerge => "lwie_attention_merge",
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksSplit => "lwie_attention_chunks_split",
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionChunksSplitF16 => "lwie_attention_chunks_split_f16",
        #[cfg(feature = "attention-chunked")]
        Kernel::AttentionMergeSplit => "lwie_attention_merge_split",
        #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
        Kernel::AttentionChunksSplitF16Pair => "lwie_attention_chunks_split_f16_pair",
        #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
        Kernel::AttentionMergeSplitPair => "lwie_attention_merge_split_pair",
        #[cfg(feature = "attention-matrix")]
        Kernel::AttentionMatrix8 => MATRIX_ENTRIES[0],
        #[cfg(feature = "attention-matrix")]
        Kernel::AttentionMatrix16 => MATRIX_ENTRIES[1],
        #[cfg(feature = "attention-matrix")]
        Kernel::AttentionMatrix32 => MATRIX_ENTRIES[2],
        #[cfg(feature = "attention-matrix")]
        Kernel::AttentionMatrixMerge => MATRIX_ENTRIES[3],
        #[cfg(feature = "speculative")]
        Kernel::Spec(layout, width) => metal::SPEC_ENTRIES[layout.index()][width.index()],
        #[cfg(feature = "speculative")]
        Kernel::SpecCopy => "lwie_spec_copy",
        #[cfg(feature = "speculative")]
        Kernel::SpecRankPair => "lwie_spec_rank_pair",
        #[cfg(feature = "speculative")]
        Kernel::PairHigh => "lwie_pair_high",
        #[cfg(feature = "speculative")]
        Kernel::PairSeed => "lwie_pair_seed",
        #[cfg(feature = "speculative")]
        Kernel::PairExact => "lwie_pair_exact",
        #[cfg(feature = "sequences")]
        Kernel::SpecConvVerify => "lwie_spec_conv_verify",
        #[cfg(feature = "sequences")]
        Kernel::SpecRingCommit => "lwie_spec_ring_commit",
        #[cfg(feature = "sequences")]
        Kernel::SpecDeltaVerify => "lwie_spec_delta_verify",
        #[cfg(feature = "sequences")]
        Kernel::SpecDeltaCommit => "lwie_spec_delta_commit",
        #[cfg(feature = "sequences")]
        Kernel::FourHigh => "lwie_four_high",
        #[cfg(feature = "sequences")]
        Kernel::VerdictSeed => "lwie_verdict_seed",
        #[cfg(feature = "sequences")]
        Kernel::FourExact => "lwie_four_exact",
        #[cfg(feature = "sequences")]
        Kernel::EightHigh => "lwie_eight_high",
        #[cfg(feature = "sequences")]
        Kernel::EightExact => "lwie_eight_exact",
        #[cfg(feature = "speculative")]
        Kernel::FirstProjectionLoad => "lwie_first_load",
        #[cfg(feature = "speculative")]
        Kernel::FirstProjectionStore => "lwie_first_store",
        #[cfg(feature = "mtp")]
        Kernel::MtpEmbed => "lwie_mtp_embed",
        #[cfg(feature = "mtp")]
        Kernel::MtpCopy => "lwie_mtp_copy",
        #[cfg(feature = "mtp")]
        Kernel::MtpPrefillInput => "lwie_mtp_prefill_input",
        #[cfg(feature = "mtp")]
        Kernel::MtpMap => "lwie_mtp_map",
        #[cfg(feature = "sampling")]
        Kernel::TopRank => "lwie_top_rank",
        #[cfg(feature = "sampling")]
        Kernel::TopExactSeed => "lwie_top_exact_seed",
        #[cfg(feature = "sampling")]
        Kernel::TopCutoff => "lwie_top_cutoff",
        #[cfg(feature = "sampling")]
        Kernel::TopExactKept => "lwie_top_exact_kept",
        #[cfg(feature = "sampling")]
        Kernel::TopCompact => "lwie_top_compact",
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

/// Entry points of the matrix attention reader's library, in `Pipelines::matrix` order.
#[cfg(feature = "attention-matrix")]
const MATRIX_ENTRIES: [&str; 4] = [
    "lwie_attention_matrix_8", "lwie_attention_matrix_16", "lwie_attention_matrix_32", "lwie_attention_matrix_merge",
];

#[cfg(feature = "attention-matrix")]
fn matrix_index(kernel: Kernel) -> Option<usize> {
    match kernel {
        Kernel::AttentionMatrix8 => Some(0),
        Kernel::AttentionMatrix16 => Some(1),
        Kernel::AttentionMatrix32 => Some(2),
        Kernel::AttentionMatrixMerge => Some(3),
        _ => None,
    }
}

/// The kernels of the FP16 prefill's TensorOps library, with their threadgroup widths.
#[cfg(feature="prefill-fp16")]
const HALF_ENTRIES: &[(Kernel,u32)] = &[
    (Kernel::PrefillHalfWeight,128), (Kernel::PrefillHalfProjection,128), (Kernel::PrefillHalfInput,128),
    (Kernel::PrefillHalfUp,64),
    (Kernel::PrefillHalfTile64,64), (Kernel::PrefillHalfTile128x32,128), (Kernel::PrefillHalfDeltaTwo,128),
    (Kernel::PrefillAttentionBlock,128), (Kernel::PrefillAttentionBlockHalf,128),
    (Kernel::PrefillAttentionBlockHalfHeadMajor,128),
];

pub(crate) struct Pipelines {
    states: [OwnedMetal; PIPELINE_SPECS.len()],
    /// The matrix attention reader: Metal tensor operations, compiled in a
    /// library of its own so that the baseline library does not depend on them.
    #[cfg(feature = "attention-matrix")]
    matrix: [OwnedMetal; 4],
    #[cfg(feature="prefill-fp16")]
    half: Option<[OwnedMetal;HALF_ENTRIES.len()]>,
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
        #[cfg(feature = "speculative")]
        source.push_str(&crate::spec_q8::instances());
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
            #[cfg(feature = "attention-matrix")]
            matrix: unsafe { Self::compile_matrix(device)? },
            #[cfg(feature="prefill-fp16")]
            half: None,
            #[cfg(feature="prefill-fp16")]
            half_checked:false,
        })
    }

    /// # Safety
    /// The caller must pass a live MTLDevice for the duration of this call.
    #[cfg(feature = "attention-matrix")]
    unsafe fn compile_matrix(device: *const c_void) -> io::Result<[OwnedMetal; 4]> {
        let source = format!("#define LWIE_ATTENTION_SPAN {}\n#define LWIE_ATTENTION_MATRIX_SPLIT {}\n{}",
            metal::ATTENTION_SPAN, u32::from(metal::ATTENTION_MATRIX_SPLIT), include_str!("attention_matrix.metal"));
        let mut error = [0_u8; 1024];
        let library = OwnedMetal(unsafe {
            lwie_metal_library(device, source.as_ptr(), source.len(), error.as_mut_ptr(), error.len())
        });
        if library.0.is_null() { return Err(setup_error("Matrix attention library", &error)); }
        let mut result = std::array::from_fn(|_| OwnedMetal(ptr::null()));
        for (i, name) in MATRIX_ENTRIES.iter().enumerate() {
            let threads = if i == 3 { 64 } else { 128 };
            let handle = unsafe {
                lwie_metal_pipeline(device, library.0, name.as_ptr(), name.len(), threads, error.as_mut_ptr(), error.len())
            };
            if handle.is_null() { return Err(setup_error(name, &error)); }
            result[i] = OwnedMetal(handle);
        }
        Ok(result)
    }

    #[cfg(feature="prefill-fp16")]
    unsafe fn compile_half(device: *const c_void) -> Option<[OwnedMetal;HALF_ENTRIES.len()]> {
        // Metal TensorOps is optional. Do not make the baseline library
        // depend on these headers, even when this Cargo feature is enabled.
        let source=format!("#define LWIE_PREFILL_ATTENTION_BLOCK_ROWS {}\n#define LWIE_PREFILL_ATTENTION_BLOCK_KEYS {}\n{}\n{}",
            metal::PREFILL_ATTENTION_BLOCK_ROWS,metal::PREFILL_ATTENTION_BLOCK_KEYS,
            include_str!("prefill_half.metal"),include_str!("prefill_attention_block.metal"));
        let mut error=[0u8;1024];
        let lib=OwnedMetal(unsafe {lwie_metal_library(device,source.as_ptr(),source.len(),error.as_mut_ptr(),error.len())});
        if lib.0.is_null() {return None;}
        let mut result=std::array::from_fn(|_|OwnedMetal(ptr::null()));
        for (i,&(kernel,threads)) in HALF_ENTRIES.iter().enumerate() {
            let name=entry(kernel);
            let pipeline=OwnedMetal(unsafe {
                lwie_metal_pipeline(device,lib.0,name.as_ptr(),name.len(),threads,error.as_mut_ptr(),error.len())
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
        #[cfg(feature = "attention-matrix")]
        if let Some(i) = matrix_index(kernel) { return self.matrix[i].0; }
        #[cfg(feature="prefill-fp16")]
        if let Some(i)=HALF_ENTRIES.iter().position(|&(k,_)|k==kernel) {
            return self.half.as_ref().map_or(ptr::null(),|p|p[i].0);
        }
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
        // The paired split attention reader binds two K/V sets.
        // Keep the bindings on the stack for every dispatch.
        const MAX_BINDINGS: usize =
            6 + cfg!(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16")) as usize;
        let mut bindings = [Binding { buffer: ptr::null(), offset: 0 }; MAX_BINDINGS];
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
        #[cfg(feature = "prefill-blocked")]
        if matches!(kernel, Kernel::PrefillEmbed | Kernel::PrefillEmbedNorm) {
            let Some((index, data)) = inline else { return Err(invalid()) };
            let rows = data.len() / 4;
            let (slots, groups, threads) = if kernel == Kernel::PrefillEmbed { (2, 32, 128) } else { (4, 1, 256) };
            if index != slots || buffers.len() != slots || rows == 0 || rows > metal::EMBED_ROWS
                || data.len() != rows * 4 || threadgroups != groups * rows as u32 || threads_per_group != threads {
                return Err(invalid());
            }
        }
        let (bytes, length) = match inline {
            #[cfg(feature = "prefill-blocked")]
            Some((_, data)) if matches!(kernel, Kernel::PrefillEmbed | Kernel::PrefillEmbedNorm) =>
                (data.as_ptr(), data.len()),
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

/// Experiment support for the multi-position microbenchmark: compile extra
/// entry points into a separate library and dispatch them directly.
#[cfg(all(test, feature = "speculative"))]
pub(crate) mod raw {
    use super::*;

    /// # Safety
    /// The caller passes a live MTLDevice.
    pub(crate) unsafe fn library(device: *const c_void, source: &str, names: &[(String, u32)])
        -> io::Result<(OwnedMetal, Vec<Option<OwnedMetal>>)>
    {
        let mut error = [0_u8; 4096];
        let library = OwnedMetal(unsafe {
            lwie_metal_library(device, source.as_ptr(), source.len(), error.as_mut_ptr(), error.len())
        });
        if library.0.is_null() { return Err(setup_error("Metal library", &error)); }
        let mut pipelines = Vec::new();
        for (name, threads) in names {
            let handle = unsafe {
                lwie_metal_pipeline(device, library.0, name.as_ptr(), name.len(), *threads, error.as_mut_ptr(), error.len())
            };
            // A launch wider than the compiled kernel allows is skipped, not fatal.
            if handle.is_null() { println!("{}", setup_error(name, &error)); }
            pipelines.push((!handle.is_null()).then_some(OwnedMetal(handle)));
        }
        Ok((library, pipelines))
    }

    impl MetalEncoder<'_> {
        pub(crate) fn dispatch_raw(&mut self, pipeline: &OwnedMetal, groups: u32, threads: u32,
            buffers: &[Slice], inline: &[u8]) -> io::Result<()>
        {
            let mut bindings = [Binding { buffer: ptr::null(), offset: 0 }; 6];
            for (binding, slice) in bindings.iter_mut().zip(buffers) {
                *binding = Binding { buffer: self.buffers[slice.buffer], offset: slice.byte_offset };
            }
            let status = unsafe {
                lwie_metal_dispatch(self.encoder, pipeline.0, groups, threads, bindings.as_ptr(), buffers.len(),
                    if inline.is_empty() { ptr::null() } else { inline.as_ptr() }, inline.len())
            };
            if status == 0 { Ok(()) } else { Err(io::Error::other(format!("raw dispatch status {status}"))) }
        }
    }
}

#[cfg(test)]
mod pipeline_table {
    use super::*;

    /// Every kernel of this feature combination that the main library serves.
    fn kernels() -> Vec<Kernel> {
        #[allow(unused_mut)] // The default build adds nothing to the base list.
        let mut all = vec![
            Kernel::Q8MatVec, Kernel::PrepareHeads, Kernel::Attention, Kernel::Convolution,
            Kernel::DeltaInputs, Kernel::DeltaStep, Kernel::DeltaOutput, Kernel::ResidualRms,
            Kernel::FfnGateUp, Kernel::Embedding, Kernel::ArgmaxTiles, Kernel::ArgmaxFinal,
        ];
        #[cfg(feature = "batch-verify")]
        all.extend([Kernel::Q8Two, Kernel::FfnTwo, Kernel::BatchStateCopy, Kernel::Q8Eight, Kernel::FfnEight]);
        #[cfg(any(feature = "batch-verify", feature = "prefill-blocked"))]
        all.extend([Kernel::Q8Four, Kernel::FfnFour]);
        #[cfg(feature = "prefill-blocked")]
        all.extend([
            Kernel::PrefillPack, Kernel::PrefillTile, Kernel::PrefillActivate, Kernel::PrefillConv,
            Kernel::PrefillDeltaInputs, Kernel::PrefillDeltaStep, Kernel::PrefillDeltaOutput,
            Kernel::PrefillPrepare, Kernel::PrefillKeys, Kernel::PrefillAttention,
            Kernel::PrefillAttentionHalf, Kernel::PrefillRms, Kernel::PrefillTileWide,
            Kernel::PrefillAttentionPair, Kernel::PrefillAttentionPairHalf, Kernel::PrefillCacheLive,
            Kernel::PrefillEmbed, Kernel::PrefillEmbedNorm,
        ]);
        #[cfg(feature = "prefill-hybrid")]
        all.push(Kernel::PrefillTileInterleaved);
        #[cfg(feature = "vocab-prune")]
        all.extend([
            Kernel::VocabNorm, Kernel::VocabHigh, Kernel::VocabSeedTile, Kernel::VocabSeedAll,
            Kernel::VocabExactSeed, Kernel::VocabExactKept,
        ]);
        #[cfg(feature = "ffn-down-tile")]
        all.push(Kernel::FfnDownTile);
        #[cfg(feature = "kv-shared")]
        all.push(Kernel::AttentionShared);
        #[cfg(feature = "recurrent-gates-fused")]
        all.push(Kernel::RecurrentGatePair);
        #[cfg(feature = "kv-fp16")]
        all.extend([Kernel::PackKvF16, Kernel::AttentionF16, Kernel::AttentionSharedF16]);
        #[cfg(feature = "attention-chunked")]
        all.extend([Kernel::AttentionChunks, Kernel::AttentionChunksF16, Kernel::AttentionMerge,
            Kernel::AttentionChunksSplit, Kernel::AttentionChunksSplitF16, Kernel::AttentionMergeSplit]);
        #[cfg(all(feature = "sequences", feature = "attention-chunked", feature = "kv-fp16"))]
        all.extend([Kernel::AttentionChunksSplitF16Pair, Kernel::AttentionMergeSplitPair]);
        #[cfg(feature = "speculative")]
        all.extend([Kernel::SpecCopy, Kernel::SpecRankPair, Kernel::FirstProjectionLoad, Kernel::FirstProjectionStore,
            Kernel::PairHigh, Kernel::PairSeed, Kernel::PairExact]);
        #[cfg(feature = "sequences")]
        all.extend([Kernel::SpecConvVerify, Kernel::SpecRingCommit, Kernel::SpecDeltaVerify, Kernel::SpecDeltaCommit,
            Kernel::FourHigh, Kernel::VerdictSeed, Kernel::FourExact, Kernel::EightHigh, Kernel::EightExact]);
        #[cfg(feature = "speculative")]
        for layout in crate::metal::SpecLayout::ALL {
            for width in crate::metal::SpecWidth::ALL {
                all.push(Kernel::Spec(layout, width));
            }
        }
        #[cfg(feature = "mtp")]
        all.extend([Kernel::MtpEmbed, Kernel::MtpCopy, Kernel::MtpPrefillInput, Kernel::MtpMap]);
        #[cfg(feature = "sampling")]
        all.extend([Kernel::TopRank, Kernel::TopExactSeed, Kernel::TopCutoff, Kernel::TopExactKept, Kernel::TopCompact]);
        all
    }

    #[test]
    fn every_kernel_resolves_to_the_pipeline_of_its_own_entry_point() {
        for kernel in kernels() {
            let index = pipeline_index(kernel);
            assert!(index < PIPELINE_SPECS.len(), "{kernel:?} resolves past the table");
            assert_eq!(PIPELINE_SPECS[index].0, entry(kernel), "{kernel:?}");
        }
    }

    #[cfg(feature = "attention-matrix")]
    #[test]
    fn matrix_kernels_resolve_to_their_own_library_entries() {
        let kernels = [Kernel::AttentionMatrix8, Kernel::AttentionMatrix16, Kernel::AttentionMatrix32,
            Kernel::AttentionMatrixMerge];
        let source = include_str!("attention_matrix.metal");
        for (i, kernel) in kernels.into_iter().enumerate() {
            assert_eq!(matrix_index(kernel), Some(i));
            assert_eq!(entry(kernel), MATRIX_ENTRIES[i]);
        }
        for rows in [8, 16, 32] {
            assert!(source.contains(&format!("LWIE_ATTENTION_MATRIX({rows})")), "{rows}");
        }
        assert!(source.contains("kernel void lwie_attention_matrix_merge("));
        assert_eq!(matrix_index(Kernel::AttentionMerge), None);
    }

    #[test]
    fn no_two_kernels_share_a_pipeline() {
        let mut reached = vec![0; PIPELINE_SPECS.len()];
        for kernel in kernels() { reached[pipeline_index(kernel)] += 1; }
        for (index, count) in reached.into_iter().enumerate() {
            assert!(count <= 1, "{} is reached {count} times", PIPELINE_SPECS[index].0);
        }

    }
}
