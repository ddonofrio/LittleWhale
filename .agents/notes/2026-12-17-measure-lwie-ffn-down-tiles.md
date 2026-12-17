# Measure four-row FFN down reuse in LWIE

The opt-in [down projection](../../inference/src/ffn_down_tile.metal) reused one set of activation loads across four weight rows per SIMD group. The [loader](../../inference/src/weights.rs) arranged the 32 down projections in four-row tiles with value and scale planes. It kept the original Q8_0 bytes, resident weight size and per-output FP32 arithmetic, and reused one four-row scratch tile during upload.

On the M5 Pro, a standalone Metal test using seven real layer matrices took 1.317 ms with packed weights versus 1.280 ms with the tile (2.8% lower latency; 30 of 30 rounds faster). All 28,672 outputs in each comparison matched bit for bit. Simple planes alone and two-row activation reuse did not produce comparable gains.

With vocabulary pruning enabled in both CLI builds, five interleaved Quijote runs with a trailing space and 100 greedy tokens improved the median post-first decode from 32.66 to 32.85 tokens/s (about +0.6%). The tile won five out of five pairs and both single-pair held-out prompts; all seven pairs matched every token ID and output byte. The packed layout remained the default and took precedence for the batch verifier.
