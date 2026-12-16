# Add LWIE GGUF inspection

Little Whale Inference Engine gained a Rust entry point for inspecting the supported GGUF directory without reading or allocating its weight data. The [crate](../../inference/README.md) documents the format boundary and fixture tests. Tokenization, model execution and the Metal backend remain separate steps.
