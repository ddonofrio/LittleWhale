# Dispatch both recurrent gate projections in one grid

The [two-column pass](../../inference/src/speculate.rs) combined the recurrent layer's 32-row alpha and beta projections in one [Metal grid](../../inference/src/spec_q8.metal). Each SIMD group handled one output row of one matrix. The alternating groups kept the original accumulation order and output buffers. Wider projections, single lanes and rollback passes kept their separate launches.

[Real-model checks](../../inference/src/spec_q8_check.rs) matched every output bit across 24 recurrent layers and three input scales. Over 81 alternating pairs the isolated 24-layer projection chain saved a median 140.7 µs with a paired median absolute deviation of 0.7 µs. The paired sequence check also preserved scored logits, token IDs and state after swaps and uneven advances. The component timing covered only these projections.
