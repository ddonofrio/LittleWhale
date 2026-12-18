# Retile the LWIE FP16 prefill projection

The optional FP16 path now uses 64×64 output tiles with two SIMD groups when the position block is divisible by 64. For other complete 32-position tiles it uses a 128×32 projection with four SIMD groups on eligible widths, with the original 64×32 fallback. The three entry points share one FP16-operand, FP32-accumulation implementation. Stored Q8_0 and the default and generation paths are unchanged.

An isolated sweep of six dense projection shapes showed a reduction of 24–48% in GPU kernel time for the best geometries over the original configuration. A separate instrumented prefill run had approximately 2.30 s of projection-kernel GPU time and 0.38 s of operand preparation on the original FP16 path. Those instrumented dispatch timings are not additive with the uninstrumented benchmark.

| Prompt IDs | Previous FP16 median | Retiled FP16 median | Median paired improvement | Faster pairs |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 3,956.2 ms | 3,381.4 ms | 14.91% | 3/3 |
| 6,000 | 8,768.1 ms | 7,175.2 ms | 18.17% | 3/3 |

All pairs used the same OmniCoder Q8_0, IDs, FP16 K/V, and fresh processes. First IDs and token bytes matched. The paired test compared two LWIE builds and did not measure llama.cpp during the same round. The prior [FP16 comparison](2026-12-18-lwie-prefill-fp16.md) still gives a stock reference; do not combine timing campaigns.

The real fixture test used both FP16 and FP32 K/V and included a pre-existing prefix. The larger 2,048- and 3,072-position block experiments lost on paired medians and were not integrated.
