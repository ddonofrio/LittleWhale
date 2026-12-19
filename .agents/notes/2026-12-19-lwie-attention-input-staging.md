# Stage a full attention block's normalized rows once

The [prefill schedule](../../inference/src/prefill.rs) identified adjacent
projections of the same normalized input. On a full 2,048-position FP16
block without a head feed, K and V reused the input staged for Q.
The last layer staged it for K and reused it for V. The
[hybrid encoder](../../inference/src/native_hybrid.rs) verified the source,
width, stride and row count. A different operation cancelled reuse.

The [P11 checks](../../inference/HYPOTHESES.md#round-0-evidence) measured
365.13 µs saved per three-projection group and 200.87 µs per final pair
over 24 balanced rotations. A real prompt kept the same live state,
cache, first ID and logits. Four independent processes reported the
same Metal allocation. The other projection groups kept their own
conversions because the timing differences were unresolved.
