# Add a recurrent convolution with circular history

The [kernel](../../inference/src/conv_step.metal) retains raw samples in three chronological slots and applies the four-tap filter and SiLU in one dispatch. Channel-contiguous slots keep adjacent lane accesses contiguous without shifting history. The kernel overwrites the QKV workspace once the raw sample is saved. The [reference fixtures](../../inference/tests/conv.rs) isolate stream carryover and validate overwrite order.
