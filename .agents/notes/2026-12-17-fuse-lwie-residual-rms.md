# Fuse LWIE residual addition and RMS normalization

[The kernel](../../inference/src/residual_rms.metal) keeps each lane's post-add values through the reduction instead of reading them from device memory again. It accepts both normalization-only and residual-plus-normalization schedules. Scalar test fixtures cover positive, negative, zero and sparse values; Rust and Metal execution are pending.
