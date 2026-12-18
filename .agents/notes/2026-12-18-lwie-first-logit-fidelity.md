# Compare all first-token logits between LWIE and llama.cpp

The same OmniCoder Q8_0 and FP16 K/V cache were used on an M5 Pro, one engine process at a time. The 385- and 1,025-ID samples are prefixes of the pinned Python fixture. The 6,000-ID sample repeated the same 3,000 IDs without retokenizing the concatenation. This diagnostic did not change either engine configuration in production and was not a latency campaign.

A scratch extension of the [reference probe](../../inference/tests/llama_prefill_probe.cpp) wrote the 248,320 FP32 logits returned by `llama_get_logits_ith(ctx, -1)`. The stock and matched-projection runs confirmed the respective Q8 Metal entry points and zero rejected activation or accumulation requests. The LWIE runtime was [f02a6b10](https://github.com/ddonofrio/LittleWhale/commit/f02a6b1037f4d44dd07c0167527f2ebdf6a3ec03). A scratch Rust test used the opt-in hybrid prefill, with vocabulary pruning disabled so it could read every logit. The test verified that the emitted first ID indexed the maximum of the raw output buffer. Full vectors were finite in all runs.

| Prompt IDs | First ID in all three | LWIE vs llama.cpp FP32 RMS | Stock vs llama.cpp FP32 RMS | LWIE vs llama.cpp FP32 max abs. | Stock vs llama.cpp FP32 max abs. |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 385 | 220 | 0.000543 | 0.006616 | 0.003232 | 0.043326 |
| 1,025 | 62 | 0.000834 | 0.007806 | 0.004719 | 0.046830 |
| 3,000 | 727 | 0.000398 | 0.008385 | 0.003302 | 0.125807 |
| 6,000 | 12,237 | 0.000617 | 0.006720 | 0.006714 | 0.047989 |

The **ordered top ten** matched in all four cases, but the logits were not bitwise identical. The distribution of the first-token logits from LWIE was closer to the FP32-projection reference on all four cases by both RMS and maximum absolute error. These are Q8 projection precision comparisons, not proof that the two engines use identical arithmetic. Four lengths of one fixture do not establish equal model quality or continuation behavior. The result measures the numerical tradeoff behind the [timing comparison](2026-12-18-lwie-prefill-benchmark-runner.md), not a new speedup.

Local evidence: `.tmp/lwie-prefill-precision-logits/` contains the exact IDs, per-arm raw binary dumps, the diagnostic code and test log.
