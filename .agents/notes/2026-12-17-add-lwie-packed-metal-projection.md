# Add a packed Metal projection for LWIE

The [projection](../../inference/src/q8_matvec.metal) consumes contiguous Q8_0 blocks and reduces one output row per SIMD group, without a dequantized matrix or a row-sized temporary. The [Rust launch contract](../../inference/src/metal.rs) validates indexing and buffer sizes. This is a starting layout, not a measured improvement.
