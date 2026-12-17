# Measure gate/up layout reuse alongside LWIE filters

Seven real OmniCoder Q8_0 layer pairs were tested on the M5 Pro with synthetic activations and byte-for-byte output checks. In 30 rotated trials, the [packed gate/up path](../../inference/src/ffn_gate_up.metal) took 2.548 ms across seven layer pairs, and the existing split-scale layout took 2.521 ms. The two-row tiled, separate and interleaved variants took 2.527 and 2.526 ms. Four-row reuse was slower (2.593 and 2.639 ms). All variants matched 86,016 output values bit for bit per trial. A scan found no zero-scale or all-zero-code block in 22,020,096 sampled Q8_0 blocks. These are elapsed times and a logical block count, not measured DRAM bytes.

Five interleaved CLI pairs on the Quijote with its trailing space and 100 greedy tokens took the median from 32.85 to 32.97 tokens/s in post-first decode (about +0.35%). Both builds used vocabulary pruning and the FFN down tile; only the second added the existing split-scale gate/up layout. It won all five pairs and both single-pair held-outs. Every pair matched the prompt IDs, 100 generated IDs and output bytes. Time to first token was not shown to improve.

The isolated FFN-down result was also rerun using the validated absolute tensor offsets: 1.317 ms packed and 1.280 ms tiled, with bitwise equality. No new gate/up layout was kept and no build defaults changed.
