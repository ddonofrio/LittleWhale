# Plan packed resident weights for LWIE

The [planner](../../inference/src/weights.rs) keeps each projection contiguous and preserves the packed row stride. It separates immutable weight placements from activation and state buffers. Synthetic cases cover the device limit, alignment, range overflow and duplicates; this does not assume a particular reported limit or demonstrate a bandwidth gain.
