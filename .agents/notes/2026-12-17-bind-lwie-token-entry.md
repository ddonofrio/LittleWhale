# Bind the LWIE token entry

[Embedding dispatch](../../inference/src/embedding.rs) validates token bounds and binds exactly one resident Q8_0 row. The kernel writes the result in place in the hidden workspace before model execution, without a CPU round trip. Fixtures cover the first and last row, bounds, overflow and dispatch order. Rust and Metal execution are pending.
