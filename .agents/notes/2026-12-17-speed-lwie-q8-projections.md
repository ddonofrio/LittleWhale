# Speed the LWIE Q8_0 projections

General and fused FFN projections now assign eight packed blocks to each SIMD group per loop iteration and apply each scale after an eight-element subdot. Disk packing, FP32 accumulation, the GPU binding ABI and CLI behavior remain unchanged. The log separates time to the first token (including prompt processing) from subsequent decode time.

On the M5 Pro, three runs per variant used the same OmniCoder Q8_0 GGUF and raw Quijote prompt with trailing space, then 100 greedy tokens. Median post-first throughput went from 10.62 to 30.90 tokens/s, median first token from 1,675.5 to 968.8 ms. All six runs produced the same 100 IDs. This is LWIE versus its prior implementation, not a measured llama.cpp comparison. The synthetic GPU fixture checks signed scales, partial blocks/row groups and the fused gate/up projection against scalar results.
