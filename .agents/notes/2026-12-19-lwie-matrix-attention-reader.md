# Read long attention caches on LWIE's matrix hardware during generation

At 50,000 tokens of context the chunked reader took 1.37 ms per layer for one query row and 5.40 ms for eight, against 0.68 ms to stream the layer's 205 MB of FP16 keys and values once: it moved half the bus rate and paid every extra row in serial arithmetic. The opt-in feature `attention-matrix` (it implies `attention-chunked` and `kv-fp16`) adds a reader built on the GPU's tensor operations, parallel over the keys.

- [The kernels](../../inference/src/attention_matrix.metal): one threadgroup per span of 512 positions (absolute boundaries) and K/V head holds every query row of the launch (four per position, padded to 8, 16 or 32); per 64 keys the scores are one `matmul2d` (FP16 operands, FP32 accumulation), the softmax update runs in base 2 with a lazy reference maximum, and the weighted values are a second `matmul2d`; a merge kernel combines the spans in order and applies the gate. They compile into a Metal library of their own.
- [`AttentionDispatch::encode_chunked_rows`](../../inference/src/attention_dispatch.rs) sends each row of a launch of two rows or more (a speculative lane) to the matrix reader when the row sees at least 2,048 positions, the others to the chunked reader; a one-row launch (a plain step) stays on the chunked reader, whose restructured form is as fast for one row and keeps plain generation bit for bit as it was (`MatrixReader`, `LWIE_ATTENTION_MATRIX=auto|always|off|lanes:N|from:N`).
- The queries and the softmax weights are rounded to FP16 for the products. Against Float64 the largest error is 1.45e-3 of the head's largest output and the root-mean-square error 5.9e-4 (chunked reader: 1.8e-6 and 6.9e-7). Carrying the weights as two FP16 halves cut the random-data error threefold, left the worst cases (set by the queries' rounding) unchanged, and cost 2% to 14%; it is not used. Rows of one launch do not affect each other, but the 8-, 16- and 32-row kernels differ in the last bits (26 of 28 lanes), so a speculative pass is no longer bit-identical to plain steps where the matrix reader runs.

## Measured

One layer alone (`attention_matrix_timing_metal.swift`, eight FP16 caches per command buffer), µs, chunked → matrix:

| Table | 1 row | 2 rows | 4 rows | 8 rows |
| ---: | ---: | ---: | ---: | ---: |
| 2,048 | 62.6 → 55.1 | 86.7 → 55.3 | 141.3 → 58.8 | 233.6 → 82.7 |
| 3,000 | 85.7 → 64.5 | 121.3 → 65.3 | 196.3 → 66.2 | 328.8 → 85.3 |
| 12,000 | 331.8 → 200.5 | 482.2 → 202.6 | 776.5 → 215.5 | 1,303.2 → 254.4 |
| 50,000 | 1,373.3 → 809.6 | 2,004.9 → 823.6 | 3,239.7 → 856.2 | 5,402.3 → 1,046.7 |

At 50,000 the matrix reader reads the table at 253 to 196 GB/s. Below 2,048 positions it loses for one row (1,536: 45.5 against 50.3 µs), which sets the threshold.

In the engine (validated set plus `sequences,attention-matrix`):

- At 3,000 tokens (python-3000, 5 alternated pairs, median [min, max], A/A noise median): plain step 30.76 → 30.56 ms, saved 0.22 [0.18, 0.25] ms (A/A 0.03); pass of 4 saved 1.20 [1.11, 1.21] ms (A/A 0.02); pass of 8 saved 1.80 [1.77, 1.88] ms (A/A 0.06). At 4,252 tokens (quijote-3000): 0.41, 1.67 and 3.22 ms.
- At 50,000 tokens (`code-a--new` alone, 255 steps after the prompt): 41.05 → 36.41 ms per step.
- At 50,000 tokens, two sequences (`code-a--new` and `code-b--new`, 1,023 passes, one run each, same binary): 54.27 → 45.13 ms per pass, 36.85 → 44.31 tokens per second in all; speculating with the model's head (`LWIE_SPECULATE=mtp`), 51.79 → 72.44 tokens per second in all, with the row policy's costs still those of the chunked reader and one-row steps also on the matrix reader; 68.97 with the final rule (one-row steps on the chunked reader), every reference ID kept.
- Tokens: the five greedy dumps (512 IDs each), plain and speculative, with the reader forced on every row; and the reference engine's IDs at 50,000 tokens: both sequences' 1,024 as a pair, and the first 256 of `code-a--new` alone.
