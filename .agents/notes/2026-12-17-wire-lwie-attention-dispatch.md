# Wire the LWIE attention dispatch sequence

[The Rust sequence](../../inference/src/attention_dispatch.rs) connected attention stages through an encoder contract, using direct cache writes and barriers at producer/consumer boundaries. The recording fixture covered both token positions, packed projection geometry, causal length and rejected offsets. The native encoder and Rust test execution remained pending.
