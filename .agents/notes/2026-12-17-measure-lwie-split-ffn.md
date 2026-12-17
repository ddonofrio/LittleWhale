# Measure separate Q8_0 value and scale planes in LWIE

The opt-in `split-ffn` build repacked only FFN gate/up weights on upload, using one temporary tensor buffer. Signed bytes and scale bits stayed exact, with the same FP32 operation order and resident tensor lengths. Single-token and experimental multi-position shaders used the same plane layout.

On the M5 Pro, five interleaved runs per build used the same OmniCoder Q8_0 GGUF and Quijote prompt with trailing space, then 100 greedy tokens. Median post-first throughput was 30.60 tokens/s packed and 30.79 tokens/s split (+0.6%); split won four of five adjacent pairs. Median load was 1,980 and 2,286 ms, respectively. All input IDs, output IDs and output bytes matched across the ten timing runs and four profiling runs.

Metal timestamp samples at steps 20, 60 and 90 showed median gate/up time of 12.42 and 12.33 ms. Sampling used a compute pass per dispatch, adds overhead and does not measure DRAM bytes. Total GPU time did not improve in the sampled builds. The split layout stayed opt-in.
