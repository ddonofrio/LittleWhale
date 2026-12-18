# Split LWIE decode attention into fixed context chunks

LWIE's decode attention readers ran as 4 threadgroups of 128 threads, so 16 SIMD groups walked the whole context one position at a time. At 3,000 positions they took about 0.8 ms per layer, about ten times the time to read the cache. The opt-in Cargo feature `attention-chunked` added a [chunked reader](../../inference/src/attention_chunked.metal), selected at run time by `LWIE_ATTENTION=chunked|legacy` (chunked by default in that build), as described in the [engine README](../../inference/README.md#optional-chunked-attention-reader).

- **Kernel A.** One threadgroup per chunk of 64 positions and K/V head. Chunks start at fixed absolute positions. Each threadgroup reads the chunk once for its four query heads, keeps the legacy score order, and writes a partial softmax and value sum per head.
- **Kernel B.** It merges the partials in chunk order with log-sum-exp and applies the gate. It is skipped when the context fits one chunk.
- **Unchanged.** The cache layout stays the same, and the query row is an explicit dimension of the kernels and the partials. The default build and every other feature behave as before.

Measurements, on the M5 Pro on AC power with no other inference process:

- **Cause first.** In an isolated Swift fixture at 3,000 positions over eight layer-sized caches, `lwie_attention_shared` took 795 µs per layer against 764 µs for its FP16 twin. The same kernel took 798 µs on 16 threadgroups against 802 µs on 4. So it was bound by latency, not memory. Noise across 25 samples was about 2 µs.
- **Chunk size.** Measured once with the same fixture at 32, 64 and 128 positions; 64 was kept. At 3,000 positions the FP16 cache took 98, 86 and 79 µs per layer, the FP32 cache 142, 122 and 117 µs. At 1,000 positions 128 lost: 55.5 µs against 34.6 µs (FP16).
- **Isolated kernels per layer.** At 13 positions, 9.8 µs against 24.8 µs for `lwie_attention_step_f16`. At 3,000 positions, 85.5 µs against 764 µs for `lwie_attention_shared_f16` (FP32 cache: 122 against 795 µs).
- **Engine.** Built with `vocab-prune,ffn-down-tile,split-ffn,kv-shared,recurrent-gates-fused,attention-chunked`, with and without `kv-fp16`. Each pair alternated the two readers from the same restored state, and each run generated 100 IDs (99 timed steps). Seven pairs per text, with legacy A/A pairs for the noise:

| Text and context | Cache | Legacy → chunked, ms per token | Saved, median (min–max) | A/A noise, median (max) |
| --- | --- | ---: | ---: | ---: |
| Python fixture, 3,000 IDs | FP16 | 37.23 → 31.65 | 5.59 (5.54–5.87) ms | 0.037 (0.115) ms |
| Python fixture, 3,000 IDs | FP32 | 37.25 → 31.78 | 5.48 (5.33–5.49) ms | 0.034 (0.173) ms |
| Quijote, 13 IDs | FP16 | 31.09 → 31.19 | −0.08 (−0.52 to +0.09) ms | 0.018 (0.084) ms |
| Quijote, 13 IDs | FP32 | 31.12 → 31.12 | +0.005 (−0.049 to +0.046) ms | 0.005 (0.054) ms |

The FP16 Quijote median came from two outlying pairs. A repeat with 11 pairs measured 0.000 ms (−0.40 to +0.07), against an A/A median of 0.025 ms (maximum 0.206): no change at 13 tokens. At 3,000 tokens of context generation went from 26.9 to 31.6 tokens/s with the FP16 cache. The 100 generated IDs matched on both texts with both cache precisions: in every timed run, and end to end, with each reader also consuming the prompt.

The [kernel fixture](../../inference/tests/attention_chunked_metal.swift) checks FP32 and FP16 caches at lengths around the chunk boundaries up to 6,000, with poisoned slots past the context and extreme scores. Scores were bit-equal to the legacy kernel's, repeated runs were bit-equal, and the worst error against Float64 was 1.3e-6 (legacy: 2.7e-5). The [multi-row form](2026-12-18-lwie-chunked-attention-rows.md) followed.
