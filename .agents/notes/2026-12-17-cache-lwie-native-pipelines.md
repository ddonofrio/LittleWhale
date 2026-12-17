# Cache the LWIE native Metal pipelines

[Native setup](../../inference/src/native_encoder.rs) combines the seven non-colliding shader entry points into one source library, validates launch limits once at creation and retains pipelines for reuse. Partial setup drops acquired objects and reports the failing entry. Clang compiled and linked the host bridge against the Metal SDK; the shader compiler and GPU were not invoked.
