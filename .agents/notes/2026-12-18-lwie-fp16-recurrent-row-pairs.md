# Share recurrent inputs between two LWIE prefill rows

For the optional FP16 projection route, a Metal SIMD group handled two adjacent rows of the same recurrent head. It shared Q, K and gate reads, but kept each row's FP32 state, reductions and chronological updates separate. The dedicated pipeline lives in the optional Metal library. The single-row kernel still handles short prefill tiles and the strict/default routes. Stored OmniCoder Q8_0 and token generation were not changed.

## Prototype results

The input was the 6,000-ID Python fixture, with the resident OmniCoder Q8_0 model and FP16 K/V. Each warm request reset the context. Four pairs alternated the order of the single- and two-row paths, after one untimed request. Every run returned greedy ID 12,237.

| Protocol | Single row median | Two rows median | Median paired gain | Faster pairs |
| --- | ---: | ---: | ---: | ---: |
| Warm, alternating within one process | 6.534 s | 6.383 s | 2.10% | 4/4 |
| Cold, alternating fresh processes | 7.143 s | 7.022 s | 1.39% | 3/4 |

## Scope of the improvement

This optimized the recurrent part of prefill, not the [FFN multiplication bottleneck](2026-12-18-lwie-fp16-ffn-profile.md). It did not establish parity with stock llama.cpp. Embedding batching was also tested in a separate control at 6,000 IDs; the first ID and bytes matched, but the paired result was -0.39%. Compile-time K specialization of the three tested FP16 projection shapes preserved the reference precision sentinel without a material kernel gain; neither variant was integrated.

## Dedicated production kernel

The control was the published retiled FP16 kernel and the candidate was built from the changed sources. Four fresh-process pairs were alternated per length. Each pair checked all input IDs and the first greedy ID and bytes.

| Prompt IDs | Previous median | Dedicated kernel median | Median paired gain | Faster pairs |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 3.524 s | 3.454 s | 1.92% | 4/4 |
| 6,000 | 6.722 s | 6.587 s | 2.19% | 4/4 |

With FP16 and FP32 K/V, the dedicated kernel preserved recurrent history, state, live K/V and all logits bit for bit at 385, 1,025 (at offset 17), 3,000 and 6,000 prompt IDs. First and next greedy IDs matched. All-feature and default Rust suites and 16 documentation checks passed.
