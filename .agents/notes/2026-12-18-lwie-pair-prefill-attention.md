# Share K/V reads across adjacent LWIE prefill queries

The tiled M5 Pro attention kernel now handles two adjacent prompt positions
per workgroup. Their causal histories overlap, so the kernel reads their
shared K/V prefix once and retains a separate FP32 online softmax state for
each query. It updates that state in the original token order. Four-position
tail batches, other GPUs, serial prefill and generation keep their previous
paths. Cache precision and workspace sizes are unchanged.

On the M5 Pro with FP16 K/V, three alternating CLI pairs at 3000 input tokens
took 8.1358/8.1536/8.1767 s before and 7.9739/7.9907/8.1510 s after.
The median dropped by 2.0%. At 6000 input tokens (the Python fixture's token
sequence repeated twice), the medians were 16.8243 and 16.2383 s, a 3.5%
reduction. A 385-token check went from 1.6645 to 1.6562 s. Input token IDs,
greedy continuations and their bytes matched at each size.

At 513, 1025, 3000 and 6000 positions, both FP16 and FP32 K/V modes
matched the single-query kernel byte-for-byte in the live history,
recurrent state, cache and first-token logits. The first and subsequent
greedy IDs matched. All-feature and default Rust suites also passed.
