# Wire the LWIE native Metal encoder

The [native adapter](../../inference/src/native_encoder.rs) binds shared schedules to Metal through a borrowed encoder. It keeps binding records on the stack and separates encoding from submission and model allocation. The Objective-C bridge was compiled and linked on Apple Silicon without dispatching GPU work. Rust compilation and model execution remained pending.
