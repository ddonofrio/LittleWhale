# Read n query rows in one pass of the chunked attention reader

The speculative step needs attention for n consecutive positions in one pass, computed with the same arithmetic as a plain step so that the two paths do not drift. Until then, the only multi-position attention was the blocked prefill's, which uses the legacy reader's serial arithmetic and cost.

What changed:

- **Host function.** [`AttentionDispatch::encode_chunked_rows`](../../inference/src/attention_dispatch.rs) encodes the [chunked reader](2026-12-18-lwie-chunked-attention.md) for 1 to 8 rows at positions `start, ..., start + n − 1`: one dispatch of kernel A and, past one chunk, one dispatch of kernel B.
- **Row layout.** Each row sees the cache up to its own position. Rows are read from and written to the blocked prefill's `qkv` and `mixed` planes.
- **Kernels.** The kernels already carried the row as a dimension, and their arithmetic for a (row, chunk) pair depends only on that row's position. They did not change.
- **Plain generation.** It calls the same function with one row.
- **Scratch.** With `speculative`, the decode workspace sizes the chunk partials for eight rows: 6.2 MiB at 3,100 positions. Otherwise it sizes them for one row.

Tests:

- **Bit-identity.** The [kernel fixture](../../inference/tests/attention_chunked_metal.swift) launched n = 2, 4 and 8 rows over FP32 and FP16 caches at six block starts: 0, inside a chunk, crossing a boundary, at boundaries 64 and 128, and ending at position 3,000. Every row was bit-identical to a single-row launch at its position.
- **Reads past a row's position.** For each row, every slot after its own position was poisoned with NaN, including the later rows of its block. The row did not change.
- **Rust.** Tests cover the launch shape, the merge condition, the rejected row counts and blocks past the capacity, and the partials size per row.

Isolated cost per layer, same timing fixture as before: median of 25 samples over eight layer-sized caches, with a spread of at most 1.5 µs. Rows sit after 13 or 3,000 cached positions.

| Cached positions | Cache | n = 1 | n = 2 | n = 4 | n = 8 |
| ---: | --- | ---: | ---: | ---: | ---: |
| 13 | FP16 | 10.2 µs | 10.4 µs | 10.7 µs | 11.6 µs |
| 13 | FP32 | 12.6 µs | 12.7 µs | 10.8 µs | 11.8 µs |
| 3,000 | FP16 | 85.6 µs | 121.3 µs | 196.8 µs | 329.7 µs |
| 3,000 | FP32 | 123.6 µs | 159.7 µs | 234.9 µs | 356.5 µs |

At 3,000 cached positions, four rows cost 2.3 times one row with the FP16 cache, against an expected bound of 1.5 times. Each added row costs about 30 to 38 µs with either cache precision. The FP32 cache holds twice the bytes yet adds the same amount per row, so the added cost is the per-row arithmetic in each chunk threadgroup, not the K/V read. A pass of four rows still costs about 1.6 ms of attention over eight layers, against about 6.6 ms for the blocked prefill's reader.

Left for later:

- The reader is not yet called by the speculative pass.
- Cutting the per-row arithmetic, such as fewer SIMD reductions per score, was left to a later decision. It would change the arithmetic of the single-row path as well.
