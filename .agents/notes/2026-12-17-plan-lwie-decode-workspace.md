# Plan the LWIE decode workspace

[The workspace planner](../../inference/src/decode_workspace.rs) separates layer-persistent state from shared scratch and rejects buffer lengths above device limits. Tests cover alignment, private cache/state ranges, mixer scratch reuse and reset scope. Rust execution requires a toolchain; no GPU buffers or model weights were accessed.
