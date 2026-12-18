# Interleave Q8 scratch for wide LWIE hybrid prefill

In eligible hybrid projections with at least 384 prompt positions,
pack eight adjacent row weights together at each input offset. Metal
loads and expands four weights at a time into contiguous 8×8 fragments,
then runs the same FP32 multiply/accumulate sequence. Accelerate
continues to read the original Q8_0 representation. Model bytes,
short and GPU-only paths, and decode are unchanged.

On the M5 Pro, final CLI runs at 3000 positions took
8.0379/8.4049/8.6322 s before and 7.8156/7.9359/8.3663 s after,
including the repack. Each pair improved and matched every token
and output byte. The median fell from 8.405 to 7.936 s. The same-binary
pilot also improved all three 385-position pairs (1.649 to 1.624 s
by median). In a same-binary 3000-position pilot the median went
from 8.299 to 7.913 s.

Exact checks against ordinary hybrid packing compared raw live
history, recurrent state, K/V and first-token logits at 385, 1025
and 3000 positions with FP16 and FP32 K/V. All six matched bit for bit.
The all-feature and blocked-only Rust suites passed.
