# Widen the FP16 prefill's blocks to 2,048 positions on long prompts

The FP16 prefill expands each Q8_0 weight matrix to FP16 once per block, whatever the block holds. At blocks of 1,024 positions that staging was about 100 ms of the 746 ms each block spends outside the attention (report T7). A wider block pays it less often per position.

What changed:

- **Width by prompt.** [`prefill::hybrid_width`](../../inference/src/prefill.rs) picks the wide block's width: 2,048 for the FP16 route once a prompt fills a block of that width, 1,024 otherwise and for the strict hybrid route. `LWIE_PREFILL_WIDTH=auto|1024|2048|4096` overrides it. The plan reallocates its scratch when the width changes, and the FP16 activation staging is sized for the widest block ([`native_hybrid::execute`](../../inference/src/native_hybrid.rs)).
- **Memory.** The scratch grows by 287 KiB per position of width: 348 MB at 1,024, 642 MB at 2,048, 1.23 GB at 4,096, plus FP16 activations of 25, 50 and 100 MB. 2,048 was chosen: half the staging for about 320 MB.

Results, `LWIE_PREFILL=fp16`, validated feature set, Python source text:

- **Bit-identical.** At 3,000, 6,000 and 12,000 IDs the final recurrent states, the live K/V cache and the first logits were equal bit for bit between widths 1,024 and 2,048: a position's arithmetic does not depend on which positions share a launch.
- **12,000 IDs**, three alternated pairs: 10,047 / 10,940 / 10,981 ms at 1,024 against 9,972 / 10,314 / 10,485 ms at 2,048; paired saving 75 to 626 ms, median 495 ms.
- **50,000 IDs**, one run each: 55,760 ms at 1,024 against 48,934 ms at 2,048, same first ID. The expected saving was about 2.4 s (half of about 100 ms per 1,024 positions); the 6.8 s seen is one run each, and the 1,024 run was 6 s slower than the 49.5 s measured on the previous base, so most of the difference is likely run-to-run variation.
- The stages profile (`LWIE_PREFILL_PROFILE=stages`) at 16,000 IDs overlapped command buffers at width 2,048 (negative gaps), so its per-stage split did not measure the change; its GPU sums were 16,115 and 16,344 ms.
- **The suite's code pair at 50,000 IDs** (`sequences`, `LWIE_CAPACITY=51200`, 1,024 tokens each): both requests returned the reference engine's 1,024 IDs, with first tokens at 47.3 s and 94.3 s (49.3 s and 98.5 s at 1,024 wide on the previous base). Metal allocations after the run: 13.83 GB, against 13.56 GB at 1,024.
