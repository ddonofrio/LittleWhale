# Profile long LWIE prefill mixers and strict Metal TensorOps

The runtime for this diagnostic is [f02a6b10](https://github.com/ddonofrio/LittleWhale/commit/f02a6b1037f4d44dd07c0167527f2ebdf6a3ec03).
The Mac mini M5 Pro uses OmniCoder 9B Q8_0 and the opt-in FP16 K/V
cache. At 6,000 prompt IDs the exact 3,000-ID Python fixture is
repeated. These are isolated Metal command times, not additive
breakdowns of an uninstrumented engine. GPUStartTime and
GPUEndTime bracket each instrumented dispatch. The instrumentation
changes command boundaries. The same first greedy IDs, 727 and 12,237,
were observed.

| Prompt IDs | Recurrent update sum | Full-attention sum | Instrumented first-token time |
| ---: | ---: | ---: | ---: |
| 3,000 | 195 ms | 279 ms | 7,596 ms |
| 6,000 | 394 ms | 1,164 ms | 15,170 ms |

The recurrent result covers the update shader, not its surrounding
projections, convolution, or normalizations. A parallel Gated
DeltaNet update is plausible (see the [paper](https://arxiv.org/abs/2412.06464)
and [Prysm's M4 Max implementation](https://www.prysmlabs.ai/blog/gated-deltanet-apple-silicon)),
but the isolated update represents about 2.6% of this observed
pipeline. Full attention grows faster with context.

## Strict tensor and tiled attention probes

In [Metal TensorOps](https://developer.apple.com/documentation/metal/running-inline-ml-operations-in-a-shader-with-metal-4),
strict FP32 retained cancellation sentinels in both operands.
Relaxed FP32 and FP16 failed them. The 64x64 direct Q8 probe decoded
weights into FP32 threadgroup tiles with no whole-matrix scratch copy.
The same input and output tokens matched in real CLI A/B. It did not
offer a repeatable long-prompt gain: the 3,000-ID paired median was 0.7%,
with one regression in three pairs. A warmed rotating test found about
5.7% lower time on the 385-ID prefix, but at 3,000 IDs none of the six
combinations passed the consistency bar. The broad variant was not
integrated.

An attention probe tried eight query positions per KV group, matrix
register rescaling, reuse of threadgroup K/V scratch, and a 32-key
variant reading FP32 products directly with its gated epilogue fused.
All passed small sampled Float64 references and agreed with the
existing causal pair output to roughly 2e-5 absolute at most.
The variants were slower than causal paired attention at the
tested depths, so none were integrated. Any gains in data reuse did not make up for the new matrix
and shuffle work on these shapes. This is
not a general rejection of tiled attention on other hardware.

The separate vectorized pair (four-wide K/V loads) reduced isolated
FP16 K/V attention time by 8–10%. End-to-end three-pair median gains
were only 0.19% at 3,000 and 0.52% at 6,000, each with a losing pair.
Tokens and bytes matched in every run. The vector path stayed
experimental.

True FP32 FFN gate/up register fusion with SiLU removed two intermediate
writes, but was slower in a synthetic 12,288-by-4,096 projection shape:
the best fused tile took 20.13 ms vs 13.74 ms at 384 positions and
53.09 ms vs 36.54 ms at 1,024. Output bits matched. Larger shapes were
substantially slower; no engine integration was attempted.
