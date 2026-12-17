# Wire the LWIE resident session

[The native model](../../inference/src/native_model.rs) queries actual device buffer constraints, compiles pipelines, uploads directly into shared storage and submits one serial compute command per greedy step. Prefill positions except the last omit the vocabulary projection. Clang compiled and linked the host-only bridge without creating a Metal device. Rust compilation and model execution are not yet verified.
