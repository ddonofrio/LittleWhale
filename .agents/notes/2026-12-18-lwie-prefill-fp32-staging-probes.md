# Record the shared FP32 staging and Strassen prefill probes

The published LWIE runtime stayed at [f02a6b10](https://github.com/ddonofrio/LittleWhale/commit/f02a6b1037f4d44dd07c0167527f2ebdf6a3ec03). The experiments preserved the stored Q8_0 and FP32 projection operands on the Mac mini M5 Pro. Neither changed generation or the default prefill path. See the [reproducible comparison](2026-12-18-lwie-prefill-benchmark-runner.md) for the current llama.cpp baseline.

## Shared FP32 projection staging

A separate scratch route expanded each eligible matrix once into a shared FP32 buffer (up to 192 MiB). Metal consumed the prefix and Accelerate the suffix, avoiding the separate expansion work in the existing hybrid path. The portable prototype retained the original route when the optional Metal pipeline could not be built or the memory guard rejected the buffer.

Each length used three alternating fresh-process pairs with exact prompt IDs, output IDs, and output bytes. The paired median used each run's relative change, not the ratio of the two latency medians.

| Prompt IDs | Existing median | Shared median | Paired speedup | Faster pairs |
| ---: | ---: | ---: | ---: | ---: |
| 897 | 2,753.9 ms | 2,759.3 ms | -0.39% | 0/3 |
| 1,025 | 2,897.7 ms | 2,827.1 ms | 2.44% | 3/3 |
| 1,281 | 3,660.5 ms | 3,589.4 ms | 1.94% | 3/3 |
| 1,537 | 4,220.9 ms | 4,189.6 ms | -0.06% | 1/3 |
| 3,000 | 7,580.9 ms | 7,378.7 ms | 2.67% | 2/3 |
| 6,000 | 15,557.7 ms | 16,184.3 ms | -3.50% | 1/3 |

The initial build ran 1,025, 3,000 and 6,000; the portable build tested the other lengths. A separate raw check of the portable build exercised 179 shared projections at 1,025 IDs and 537 at 3,000. Recurrent state, live K/V, first logits and five greedy IDs matched exactly with either FP16 or FP32 K/V.

The modest local gain was not consistent across the nearby lengths or at 6,000. The extra dense buffer and pipeline stayed out of the engine. Raw measurements are in the local working copy: `.tmp/lwie-prefill-dense-tiles-integration/ab-shared-dense-2/summary.json` and `.tmp/lwie-prefill-dense-tiles-portable/ab-short-portable/summary.json`.

## One level of Strassen

The [CUTLASS study](https://arxiv.org/abs/1808.07984) reported gains with fused preparation and accumulation on different hardware. To check whether even a basic version paid off here, a synthetic GPU-only probe compared the same strict FP32 Metal TensorOps kernel on pre-expanded FP32 operands against one Strassen level: combine quadrants, run seven smaller products, then assemble the result. It included preparation and joining in the GPU timing. Each shape had seven retained alternating pairs after warm-up.

| M × K | Prompt positions | Standard median | Strassen median |
| --- | ---: | ---: | ---: |
| 4,096 × 4,096 | 1,024 | 5.43 ms | 5.91 ms |
| 12,288 × 4,096 | 1,024 | 16.21 ms | 17.17 ms |
| 4,096 × 12,288 | 1,024 | 16.37 ms | 17.55 ms |
| 4,096 × 4,096 | 384 | 2.16 ms | 3.09 ms |
| 12,288 × 4,096 | 384 | 6.09 ms | 7.92 ms |

All five shapes lost, even without the cost of expanding Q8. At 1,024 positions the RMS error against 256 sampled Float64 dots rose by roughly 36–39%. That does not rule out a fused implementation, but it does not justify adding this version. No model run used Strassen. Local code and logs are under `.tmp/lwie-prefill-strassen/`.
