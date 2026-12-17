# Add a two-token recurrent mixer fixture

[The fixture](../../inference/tests/delta_chain_metal.swift) encoded the three recurrent mixer stages for two tokens before reading back. Sparse inputs distinguished grouped Q/K addressing, separate value-head state and raw convolution history. The standalone host type-checked; GPU execution and integration with the Rust host remained separate.
