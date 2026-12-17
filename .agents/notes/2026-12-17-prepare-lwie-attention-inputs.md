# Prepare LWIE attention inputs in place

[The attention input shader](../../inference/src/attention_inputs.metal) fused normalization and partial text RoPE without materializing a normalized vector, and let the projections target the current K/V slots directly. [The host contract](../../inference/src/attention_inputs.rs) computed the slot and reusable rotation row. A synthetic numerical check covered all text axes; GPU execution and host integration remained pending.
