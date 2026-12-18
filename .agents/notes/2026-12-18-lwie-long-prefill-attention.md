# Measure the long warm-prefill gap and query reuse

The [cold and warm 3,000-ID comparison](2026-12-18-lwie-fp16-first-request.md) left open whether the longer context gap was also first-use overhead. For 6,000 IDs, each engine loaded the same OmniCoder Q8_0 once with FP16 K/V, reset the context between requests, and processed the repeated Python fixture five times without prompt caching. Every run returned greedy ID 12,237.

| Engine | First | Subsequent (s) | Warm median |
| --- | ---: | --- | ---: |
| LWIE opt-in FP16 | 7.834 s | 7.535, 7.489, 7.325, 7.163 | 7.407 s |
| llama.cpp stock b13368 | 5.485 s | 5.473, 5.478, 5.481, 5.517 | 5.480 s |

The two engines ran sequentially, with one sequence each. At 6,000 the gap persisted with resident weights. The subsequent LWIE requests reported 7.16–7.53 s on the GPU; treating the whole difference as cold submission delay would be incorrect. The reference selected its FP16 K/V TensorOps flash-attention kernel.

## Four neighboring queries per K/V read

The prototype reused each K/V read across four adjacent causal queries instead of two. It kept the arithmetic and chronological softmax updates for each query. The two paths matched recurrent state, live K/V, all first logits and the next greedy ID bit for bit at 385, 1,025 (with offset 17), 3,000 and 6,000 prompt IDs. Those checks disabled vocabulary pruning to observe all logits.

| Prompt IDs | Paired end-to-end gain (fresh processes) | Faster pairs |
| ---: | ---: | ---: |
| 3,000 | 0.39% | 2/4 |
| 6,000 | 1.92% | 3/4 |

A second 6,000-ID run alternated the two paths around a reset in one resident process. After one untimed request, the four pairs yielded a median paired gain of 0.26% (3/4 faster). This did not reproduce a material end-to-end gain; the variant was not integrated.

Metal exposed timestamps at encoder boundaries but not at dispatch boundaries on this device. A separate instrumented probe surrounded the affected shaders with sampled compute passes in the same command buffer, without a host wait between passes. Its partial long-context series was not treated as an end-to-end comparison. Profiling did not change the stored weights, the default path, or generation.
