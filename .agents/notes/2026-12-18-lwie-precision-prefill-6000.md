# Check LWIE prefill at 3,000 and 6,000 prompt IDs

The comparison uses the same Mac mini M5 Pro, OmniCoder 9B Q8_0 and FP16
K/V as the [projection precision probe](2026-12-18-lwie-llama-projection-precision.md).
It compares LWIE hybrid at [2b51d052](https://github.com/ddonofrio/LittleWhale/commit/2b51d0525dea27783653aef5304a7eae9f2b1b87),
ordinary llama.cpp b13368, and the same llama.cpp build with Q8 projection
operands and accumulation requested in FP32. Model load and tokenization are
outside these measurements. Runs were sequential, rotating engine order in
each set of three. The 6,000-position case repeats the exact list of 3,000
fixture IDs twice; it does not retokenize a repeated string.

| Prompt IDs | LWIE hybrid FP32, ms | Normal llama.cpp, ms | llama.cpp FP32 Q8 projections, ms |
| --- | ---: | ---: | ---: |
| 3,000 runs | 8,093.3 / 8,638.2 / 8,448.9 | 3,127.84 / 3,096.88 / 3,092.40 | 8,353.92 / 8,366.76 / 8,099.78 |
| 3,000 median | **8,448.9** | **3,096.88** | **8,353.92** |
| 6,000 runs | 15,283.9 / 15,593.3 / 15,476.2 | 6,116.15 / 5,876.21 / 5,844.15 | 16,510.5 / 16,216.2 / 15,327.4 |
| 6,000 median | **15,476.2** | **5,876.21** | **16,216.2** |

All three modes selected ID 727 at 3,000 and 12,237 at 6,000. The probe
verified the selected Metal kernel and reported no rejected FP32 activation
or accumulation requests (1,494 Q8 projection operations at 3,000 and
2,988 at 6,000). The weights on disk remained Q8_0 in all modes.

At 3,000, LWIE took 1.1% longer than the FP32-projection reference in this
campaign. At 6,000, it took 4.6% less time by median, winning two of the
three paired rounds. This is a result for the specified input and projection
precision, not general engine parity. Ordinary llama.cpp remained 2.73×
faster at 3,000 and 2.63× faster at 6,000. No generation changes are included.

The [probe source](../../inference/tests/llama_prefill_probe.cpp) accepts
both fixture lengths. Use the same build command as in the first note
and supply a bracketed array of comma-separated token IDs.
