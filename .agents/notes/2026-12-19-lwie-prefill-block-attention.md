# Compute the FP16 prefill's attention as block products

In the blocked prefill every query position walked its whole causal prefix by itself, so a block of 1,024 positions read the cached keys and values 512 times (the paired kernel) with a serial step per key. At long prompts this was most of the time to the first token.

What changed:

- **Kernel.** [`prefill_attention_block.metal`](../../inference/src/prefill_attention_block.metal): a threadgroup takes 8 positions of a block and the 4 query heads of one K/V head (32 query rows). For each chunk of 64 keys it computes the scores and the weighted value sum as two Metal TensorOps products, with a row softmax between them in threadgroup memory. The queries and the softmax weights are rounded to FP16, the cache is read as stored (FP16 or FP32), and both products accumulate in FP32. A row keeps its reference maximum until a score exceeds it by 2^8, so the accumulators are rescaled only when a maximum moves. A later key of the same block gets weight 0 exactly, and keys after a threadgroup's last position are never read.
- **Selection.** The FP16 route's encoder ([`native_hybrid.rs`](../../inference/src/native_hybrid.rs)) replaces each per-query attention launch by one block launch. `LWIE_PREFILL_ATTENTION=auto|auto:N|block|query` selects it; `auto`, the default, starts at 64 keys, where one launch of each costs the same. The strict `hybrid` and `blocked` modes keep the per-query kernels.

One launch, FP16 cache, command-buffer GPU time, median of 5 ([timing fixture](../../inference/tests/prefill_attention_block_timing_metal.swift)); N positions whose last sees L keys:

| N | L | per-query | block | useful multiply-adds per second, block |
| ---: | ---: | ---: | ---: | ---: |
| 32 | 3,000 | 1.73 ms | 0.29 ms | 2.7 × 10^12 |
| 1,024 | 3,000 | 21.97 ms | 3.44 ms | 6.1 × 10^12 |
| 1,024 | 12,000 | 123.6 ms | 16.1 ms | 6.0 × 10^12 |
| 32 | 50,000 | 19.5 ms | 5.5 ms | 2.4 × 10^12 |
| 256 | 50,000 | 157.6 ms | 18.9 ms | 5.5 × 10^12 |
| 1,024 | 50,000 | 689.7 ms | 69.7 ms | 6.0 × 10^12 |

The block kernel is bound by its arithmetic and the softmax between the two products, not by memory: it moves 3 to 40 GB/s of table. With an FP32 cache it reached 2.4 to 2.5 × 10^12 (173.7 ms against 977.8 ms at 1,024 × 50,000). At 32 keys or fewer the per-query kernel is faster (0.05 against 0.09 ms); from 64 keys the block kernel is as fast or faster.

Time to the first token, Python source text, fresh process per run, `LWIE_PREFILL=fp16`, validated feature set:

| Prompt IDs | per-query | block | first ID |
| ---: | ---: | ---: | --- |
| 3,000 | 3,092.9 and 2,765.2 ms | 2,704.7 and 2,683.5 ms | same |
| 32,000 | 66.18 s | 28.80 s | same |
| 50,000 | 149.07 s | 49.51 s | same |

The suite's two prompts of 50,000 IDs as a pair (`sequences`, `LWIE_CAPACITY=51200`, 1,024 tokens each) returned the reference engine's 1,024 greedy IDs for both requests, with first tokens at 49.3 s and 98.5 s, against 149.9 s and 298.4 s with the per-query kernels. The last layer that the blocked prefill completes to feed the MTP head goes through the same launch replacement.

Quality: against Float64 the block kernel's error, relative to the largest output of its head, was at most 4.4e-4 on random data and 1.8e-3 with one key dominating by 120 in score ([fixture](../../inference/tests/prefill_attention_block_metal.swift)); the per-query FP32-arithmetic kernel's was 1.0e-5. In the model, from 385 to 12,000 prompt IDs, the block products moved the first logits by at most 0.013 (root mean square 0.0013) from the per-query FP16 route, while the FP16 route already differs from the strict route by up to 0.064 (0.0035); the first IDs were equal in all three. The generation benchmark's `modes` step returned llama.cpp's 100 IDs on all four cases in every mode.
