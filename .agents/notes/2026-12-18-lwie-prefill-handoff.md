# Hand off the LWIE prefill performance investigation

For the latest published state, memory investigation, and machine handover, see the [current optimization handover](2026-12-18-lwie-optimization-handover.md). The results below are the earlier strict-FP32 baseline.

## Result

The [opt-in hybrid prefill](../../inference/README.md#optional-hybrid-prefill-on-m5-pro) on the Mac mini M5 Pro reaches the first greedy token for the 3,000-ID Python fixture in **7.65 s**, versus **93.69 s** in the [original serial baseline](2026-12-18-batch-lwie-prefill.md). The published runtime is [6d45e42d](https://github.com/ddonofrio/LittleWhale/commit/6d45e42d1f833d092c0302a4a8f6091655619ac9). The stored OmniCoder Q8_0 and FP32 projection operands were preserved. Serial is still the default, and generation after the first token was not optimized in this investigation.

| Prompt IDs | LWIE FP32 | llama.cpp FP32 Q8 projections | llama.cpp stock | First greedy ID |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 7.65 s | 7.60 s | 2.74 s | 727 |
| 6,000 | 14.66 s | 15.53 s | 5.75 s | 12,237 |
| 12,000 | 30.35 s | 31.11 s | 11.81 s | 12,237 |

Each row is a median of three rotated fresh-process rounds with identical IDs, GGUF, and FP16 K/V. Loading and tokenization are excluded. The long cases repeat the original fixture rather than retokenizing the concatenation. See [3,000 and 6,000 details](2026-12-18-lwie-rebalance-wide-prefill.md#comparison-with-llamacpp-after-rebalancing) and [12,000 details](2026-12-18-lwie-prefill-12000.md).

**LWIE is near parity at 3,000 and below the FP32-projection reference in all three rounds at 6,000 and 12,000. It does not match stock llama.cpp.** Stock stages projection operands in FP16 and accumulates in FP32, with the same stored GGUF. The matched reference uses FP32 operands in its Q8 projection kernel; matching those operands does not imply identical arithmetic in the rest of the graph.

## Changes retained

- [Layer-major blocked prefill](2026-12-18-batch-lwie-prefill.md), using the existing [resident FFN layouts](2026-12-18-lwie-prefill-resident-layouts.md). This removes the serial per-position weight scan.
- [Wider Metal projection tiles](2026-12-18-lwie-prefill-wide-m5.md), [grouped tails](2026-12-18-lwie-prefill-group-tail.md) and [masked partial tiles](2026-12-18-lwie-prefill-partial-tile.md). The physical tile may contain padding, but padded positions never touch the live cache or recurrent state.
- [Concurrent Metal and Accelerate FP32 projections](2026-12-18-lwie-hybrid-prefill.md), with [width-dependent splitting](2026-12-18-lwie-adapt-hybrid-prefill.md), [larger blocks](2026-12-18-lwie-widen-hybrid-blocks.md), [row stripes](2026-12-18-lwie-stripe-hybrid-tiles.md) and [interleaved Q8 scratch](2026-12-18-lwie-interleave-q8-prefill.md). The last engine change [shifted wide projections to 28% CPU](2026-12-18-lwie-rebalance-wide-prefill.md), cutting 4.06% and 2.36% of paired latency at 3,000 and 6,000.
- [Shared K/V reads across adjacent query positions](2026-12-18-lwie-pair-prefill-attention.md) and a [priority queue for BPE merges](2026-12-18-lwie-queue-bpe-merges.md). The tokenizer improvement is measured separately from prefill.

## Experiments left out

- [Recurrent state, attention and projection profiling](2026-12-18-lwie-prefill-mixer-profile.md): recurrent update was a small fraction of observed latency. Tiled attention, vector reads, FFN fusion in registers, and direct strict TensorOps did not show a reliable end-to-end win.
- [Shared FP32 staging and Strassen](2026-12-18-lwie-prefill-fp32-staging-probes.md): dense shared staging was exact but inconsistent and slower at 6,000. Strassen lost on all tested shapes and increased sampled numerical error.
- [Causal tails, split K/V, and 19 strict Metal tile geometries](2026-12-18-lwie-prefill-attention-geometry-probes.md): kernel gains did not become a stable material gain in actual prefill. The best isolated dense geometry improved at most 1.3%.
- [Wider CPU share, lower threshold, and shared-event scheduling](2026-12-18-lwie-bound-hybrid-prefill-tuning.md): the shape-selective 30% share lost all 12 pairs; the lower cutoff and single Metal submission were mixed across lengths.
- A separate private Metal buffer for the GPU-only Q8 pack was also mixed (paired +0.33%, +0.19%, -0.18% at 3,000, 6,000 and 1,857 IDs, respectively). It was not integrated.

## Correctness and next decision

The [resume test](2026-12-18-lwie-prefill-resume-checks.md) checked 16 cases across FP16/FP32 K/V, including live context offsets. The wide split preserved recurrent state, live K/V and first logits bit for bit relative to the prior split, with the same first and next greedy IDs and untouched cache past the live range. The [22-case numerical audit](2026-12-18-lwie-prefill-diverse-logits.md) matched the first greedy ID in all three engines for every case; it is not a quality or continuation benchmark. Use the [comparison runner](2026-12-18-lwie-prefill-benchmark-runner.md), with [concurrency protection](2026-12-18-lwie-serialize-prefill-benchmark.md), for fresh timing.

The measurable next decision is whether an **explicit, opt-in** experiment with FP16 projection operands and FP32 accumulation is acceptable, keeping the stored Q8_0, the strict FP32 route, and generation unchanged. Check speed and numerical behavior separately. If strict FP32 remains a hard requirement, keep the current path until a materially faster full-precision projection is demonstrated; the tested alternatives did not close the stock latency gap.
