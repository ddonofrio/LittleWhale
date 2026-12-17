# Fuse LWIE FFN gate and up projections

[Paired Q8_0 projection](../../inference/src/ffn_gate_up.metal) writes one output vector rather than materializing gate and up intermediates separately. The [FFN dispatch](../../inference/src/ffn.rs) uses that vector in the packed down projection. Rust fixtures cover signed scores and lifetime-based reuse of mixer storage. No GPU execution or performance measurement has been performed.
