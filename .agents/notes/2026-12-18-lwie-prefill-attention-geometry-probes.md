# Bound further gains from attention and dense FP32 tiling

The engine stayed at [f02a6b10](https://github.com/ddonofrio/LittleWhale/commit/f02a6b1037f4d44dd07c0167527f2ebdf6a3ec03). The experiments did not change generation, projection precision, stored Q8_0 weights, or the default prefill mode.

## Attention variants

The existing Metal prefill kernel shares the ordered K/V prefix between two neighboring queries. A variant processed the common prefix without the causal check and handled the one extra key for the second query separately. Isolated paired kernel time improved by about 3–11% with FP16 K/V across 256 and 1,024 query positions and history offsets 0, 2,560 and 5,760. The FP16 and FP32 K/V synthetic outputs were bitwise identical to the existing kernel. Computing only the nontrivial softmax exponential without separating the final key was flat or mixed.

Four alternating fresh-process pairs per length used the real OmniCoder Q8_0 fixture and kept all input IDs, output IDs, and output bytes identical.

| Prompt IDs | Existing median | Separate final key median | Paired improvement | Faster pairs |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 7,606.1 ms | 7,579.1 ms | 0.42% | 4/4 |
| 6,000 | 15,617.0 ms | 15,557.75 ms | -0.28% | 2/4 |

The ratio of unpaired medians was not taken as evidence of improvement when the paired measurements disagreed. The variant was not integrated.

A second implementation split the key sequence into 128-, 256-, or 512-key intervals and merged online-softmax states, as in the reduction studied by [Flash-Decoding](https://crfm.stanford.edu/2023/10/12/flashdecoding.html). This probe targeted **prefill** with 256 query positions, not the decode path. The sampled Float64 oracle error was below 1.3e-7 and the full synthetic output difference from the current kernel was below 2.0e-5. The longer FP16 K/V cases gained only a few percent, while most FP32 K/V configurations were slower. The separate scratch and reduction did not justify an engine A/B.

Local logs: `.tmp/lwie-prefill-attention-prefix-split/` and `.tmp/lwie-prefill-attention-tail/ab-main/summary.json`.

## Strict Metal TensorOps geometry

Nineteen combinations of row and position tiles and 1, 2, 4, or 8 SIMD groups were tested. The probe used dense FP32 buffers on both sides, Metal safe math, and no expansion, CPU split, or model run. Every combination preserved both independently tested low mantissas and passed an oracle check against 24 sampled Float64 dots in each workload. The best entry in each shape below was selected after measurement, so the difference is an optimistic bound for this sweep, not a held-out result.

| M × K | Prompt positions | Reference 64×32, 4 groups | Fastest tested |
| --- | ---: | ---: | ---: |
| 4,096 × 4,096 | 384 | 2.053 ms | 2.032 ms |
| 4,096 × 4,096 | 1,024 | 5.427 ms | 5.373 ms |
| 12,288 × 4,096 | 384 | 6.093 ms | 6.031 ms |
| 12,288 × 4,096 | 1,024 | 16.205 ms | 16.049 ms |
| 4,096 × 12,288 | 384 | 6.190 ms | 6.112 ms |
| 4,096 × 12,288 | 1,024 | 16.345 ms | 16.279 ms |

A 64×64 tile with eight SIMD groups led five shapes. None improved by more than 1.3%, even without Q8 staging. The direct dense path already showed limited real gains in the [staging probes](2026-12-18-lwie-prefill-fp32-staging-probes.md). No geometry was integrated. Local source and six runs: `.tmp/lwie-prefill-mpp-geometry/fixed-*.log`.
