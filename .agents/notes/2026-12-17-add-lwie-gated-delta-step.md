# Add a single-token gated delta step for LWIE

The [recurrent Metal kernel](../../inference/src/delta_step.metal) gives one SIMD group a contiguous state row. It reuses the loaded state across both dot products and stores the result directly into the persistent state. The [scalar reference](../../inference/src/delta.rs) covers transition order and state carryover. The intended traffic pattern is an implementation property, not a measured speedup.
