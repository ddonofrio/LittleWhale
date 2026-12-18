# Test Metal concurrency and graph ordering at long prefill

Neither candidate was integrated. All real runs used the same OmniCoder Q8_0 and FP16 K/V. The primary comparison used the 6,000-ID Python fixture, with the model resident and a cleared context per request. Every run at that length returned greedy ID 12,237.

## Upstream controls

Each process ran one cold and two warm requests. Controls were alternated as stock, disabled, disabled, stock. Only the named b13368 runtime option was changed per comparison, confirmed by its Metal startup log.

| Option disabled | Order | Stock warm median | Disabled warm median | Disabled slowdown |
| --- | --- | ---: | ---: | ---: |
| Concurrent dispatch | stock first | 5.623 s | 5.691 s | 1.21% |
| Concurrent dispatch | disabled first | 5.539 s | 5.621 s | 1.48% |
| Graph optimization | stock first | 6.186 s | 6.128 s | -0.94% |
| Graph optimization | disabled first | 5.794 s | 5.882 s | 1.51% |

Concurrent dispatch had a small repeatable effect on the upstream path. Graph optimization did not show a consistent effect in this short campaign. No measurements were pooled across different runtime options.

## LWIE concurrent compute encoder

The scratch candidate dispatched the independent FP16 weight and activation packs concurrently, with conservative buffer barriers elsewhere and a serial encoder for the final token. Four tests with FP16 K/V preserved recurrent history, state, live K/V, all first logits and the next greedy ID bit for bit at 385, 1,025 (offset 17), 3,000 and 6,000 prompt IDs.

| Comparison | Median paired gain | Faster pairs |
| --- | ---: | ---: |
| Cold, 3,000 IDs | -0.59% | 1/4 |
| Cold, 6,000 IDs | 0.58% | 2/4 |
| Warm, 6,000 IDs | 0.22% | 3/4 |

The warm comparison alternated order on one resident model after an untimed request. It did not establish a material end-to-end gain. The [measured first-request driver delay](2026-12-18-lwie-metal-scheduling-and-ffn-baseline.md) remained a separate question, motivating an asynchronous first-block submission test.
