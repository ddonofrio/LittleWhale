# Select the LWIE greedy output token on device

[The output path](../../inference/src/output.rs) chains packed projection and a two-stage argmax. Only a four-byte winning ID needs host readback. The reference checks ties across tiles, NaNs, signed zero, and the final vocabulary entry. No Metal submission or Rust execution was performed.
