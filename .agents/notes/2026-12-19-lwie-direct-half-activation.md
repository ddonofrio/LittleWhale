# Store the FP16 down projection input directly

The [hybrid encoder](../../inference/src/native_hybrid.rs) used the
[FP16 prefill library](../../inference/src/prefill_half.metal) to write
the rounded result of FP32 SiLU times up into the existing input plane.
This removed the intermediate FP32 write and reread and one conversion
dispatch on full 2,048-position blocks without a prediction head.
The encoder checked the following projection's shape, stride and source.
Tails, other widths, head feeds and other precision paths kept their
previous staging.

On the M5 Pro, 41 paired trials of eight operations each gave a median
saving of 744.56 µs per activation and staging step at 2,048 × 12,288.
The 90th percentiles of the absolute deviations were 49.73 µs for
identical controls and 34.52 µs for paired differences. A single
operation per command had been too noisy. This measured only that step.

The [model regression](../../inference/src/native_model.rs) checked all
live K/V, recurrent state, first logits and output bits against the
separate conversion at 2,048, 2,081 and 4,151 input tokens. It counted
zero, 31 and 62 direct stores respectively. Metal allocation matched on both
blocks that used the new kernel. The first cold control at 2,048 had
higher transient allocation in the combined run. That shape used the
original path on both arms. One cold pair did not resolve a peak difference.
