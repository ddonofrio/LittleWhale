# Verify known positions in LWIE batches

The opt-in batch verification shares packed weights across two or four positions for the mixers, FFN, and vocabulary projection. Small operations use the existing kernels. Recurrent steps still update history and state in causal order; attention reads only the prefix for its position. The normal console does not use this path.

With the exact OmniCoder Q8_0 and Quijote prompt, the two- and four-position Metal tests matched all logits, active K/V, convolution history and recurrent state with zero difference at printed precision. The winning IDs and the next token on the sequential route match. Four known positions took 69.19 ms in the batch diagnostic vs 127.92 ms sequential. Timings include diagnostic readback/allocation, not speculative acceptance or production throughput.

Run explicitly on Apple Silicon with exclusive inference access and `LWIE_TEST_GGUF` set: `cargo test --manifest-path inference/Cargo.toml --release --features batch-verify --lib known_positions_match_sequential_logits_and_state -- --ignored --nocapture`.
