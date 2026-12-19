# Bring LWIE's chunked attention reader toward the bus with the same arithmetic

At 50,000 tokens of context the [chunked reader](../../inference/src/attention_chunked.metal) took 1.37 ms per layer, 11.0 ms of a 40.7 ms step, against 0.68 ms for a plain read of its 204.8 MB of K and V. The [attribution](2026-12-19-lwie-long-context-attribution.md) found two causes. In the value half, each of a threadgroup's four SIMD groups walked the same 64 V rows serially, reading at 54% of the bus. The merge ran in 16 threadgroups, each walking 782 chunk records serially.

New split kernels do the same floating-point operations in the same order:

- **Value half.** Each SIMD group owns 64 channels of the four query heads of its K/V head, so each V row is read once per threadgroup. Each lane reads its two adjacent channels in one load, eight positions ahead.
- **Merge.** All threads stage each chunk's weight and sum in threadgroup memory. The per-channel chain then runs with one thread per channel in 64 threadgroups per row, reading 16 records ahead.

Every output is bit-identical to the old reader's. The fixture found zero differing values in every case: 1, 2, 4 and 8 rows at 3,000, 12,000 and 50,000 positions, FP16 cache.

[`AttentionDispatch`](../../inference/src/attention_dispatch.rs) selects the kernels with `LWIE_CHUNKED_READER=auto|serial|split`. `auto`, the default, runs the split kernels, which were faster in every case measured. Past 2,048 chunks (131,072 positions) the split merge cannot stage the records, so the serial merge runs.

Fixture ([attention_chunked_timing_metal.swift](../../inference/tests/attention_chunked_timing_metal.swift), `LWIE_FIXTURE_SPLIT=1`), GPU time per layer, median of 25:

| Cached positions | 1 row | 2 rows | 4 rows | 8 rows |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 86.1 → 52.4 µs | 121.6 → 69.1 | 197.2 → 114.2 | 330.1 → 179.4 |
| 12,000 | 333.1 → 198.3 | 484.0 → 264.2 | 780.6 → 441.6 | 1,309.6 → 742.2 |
| 50,000 | 1,374.9 → 819.0 | 2,010.1 → 1,072.1 | 3,249.5 → 1,818.0 | 5,423.3 → 3,107.1 |

At 50,000 positions with one row, the split reader reads K and V at 250 GB/s, 83% of the bus. Kernel A' takes 757 µs against the 675 µs floor, and the merge takes 50 µs instead of 286. Extra rows cost 40 to 47% less than before, but they still cost about 0.33 ms each, because every row's threadgroups read the chunk again.

In the engine at 50,000 tokens of context, with the validated build plus `sequences` and `LWIE_PREFILL=fp16`:

- **One step:** 36.2 ms of GPU against 40.7 ms. The reader's share fell from 11.0 to 6.55 ms.
- **The suite's `coding-new` pair:** the same 2 × 1,024 greedy IDs as the reference engine. A pass of the two sequences took 45.4 ms against 54.3 ms, and the pair made 44.0 tokens per second in all against 36.8.

Left for later: a launch that shares each chunk's K and V across its rows, for speculative lanes.
