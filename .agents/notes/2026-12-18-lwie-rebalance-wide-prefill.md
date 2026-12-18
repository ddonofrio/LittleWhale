# Rebalance wide LWIE prefill projections across CPU and GPU

Dividing the CPU output into eight independent 16-column-aligned slabs improved isolated FP32 Accelerate latency (up to 37%), but retaining the old 20% share did not improve real first-token latency. The selected route gave the CPU approximately 28% of the aligned projection rows only when the physical tile contained at least 960 prompt positions. It kept the previous single-call route for smaller shapes. The reusable FP32 workspace grew by about 15.4 MiB and still counts toward the Metal working-set guard. This changed no stored Q8_0 weights, FP32 operand types, default prefill mode, or generation kernels.

Three alternating fresh process pairs per case compared the finished change with the previous runtime, [f02a6b10](https://github.com/ddonofrio/LittleWhale/commit/f02a6b1037f4d44dd07c0167527f2ebdf6a3ec03). The Mac used the same OmniCoder Q8_0 model, identical IDs, and FP16 K/V. Time to first greedy token excluded load and tokenization.

| Prompt IDs | Previous median | Rebalanced median | Median paired improvement | Faster pairs |
| ---: | ---: | ---: | ---: | ---: |
| 385 | 1,609.4 ms | 1,623.3 ms | -1.63% | 1/3 |
| 3,000 | 7,517.9 ms | 7,196.5 ms | 4.06% | 3/3 |
| 6,000 | 15,637.4 ms | 15,339.6 ms | 2.36% | 3/3 |

At 385 real positions the 28% branch is inactive; the observed timing was mixed. The separate prototype campaign gave paired improvements of 4.48% and 3.99% at 3,000 and 6,000, each in all three pairs. No campaigns were pooled. Each real pair preserved the full sampled output ID sequence and bytes.

A dedicated test checked the recurrent history and state, live K/V, all first logits, and the next greedy token with FP16 and FP32 K/V at 385, 1,025, 3,000 and 6,000 positions. Local logs and timing pairs are under `.tmp/lwie-prefill-accelerate-ready/`; CPU slab calibration and the earlier layout comparisons are under `.tmp/lwie-prefill-accelerate-layout/`.

## Comparison with llama.cpp after rebalancing

The [reproducible runner](2026-12-18-lwie-prefill-benchmark-runner.md) measured the new runtime in three rotated fresh-process rounds per size against pinned llama.cpp b13368. The prompt IDs, Q8_0 GGUF and FP16 K/V were identical. Values are median times to first token, excluding load and tokenization.

| Prompt IDs | LWIE FP32 | llama.cpp stock | llama.cpp FP32 Q8 projections | First ID |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 7,648.20 ms | 2,737.78 ms | 7,601.62 ms | 727 |
| 6,000 | 14,657.50 ms | 5,748.00 ms | 15,530.70 ms | 12,237 |

For 3,000 IDs, LWIE was 0.6% slower by median than the matched-projection reference, winning one of the three rounds. For 6,000 it was 5.6% faster by median, winning all three rounds. Stock llama.cpp still finished about 2.8x and 2.6x sooner. Stock uses FP16 operands with FP32 accumulation for its Q8 tensor kernel; the diagnostic reference forces the FP32 projection route. The two comparisons are distinct. These runs were not pooled with the LWIE-only A/B above. Logs live under `.tmp/lwie-prefill-accelerate-ready/compare-{3000,6000}/`.
