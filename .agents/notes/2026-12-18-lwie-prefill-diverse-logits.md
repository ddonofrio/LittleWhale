# Validate LWIE first-token logits beyond the benchmark fixture

The [initial four-length audit](2026-12-18-lwie-first-logit-fidelity.md) used the same Python fixture. This second check covered 22 cases: ten Python prefixes spanning batch boundaries, and a short, medium, and long prefix of each of four synthetic corpora (Spanish, English, Japanese, and structured JSON). The three engines used identical token ID arrays generated once by the LWIE tokenizer. Neither the engine nor the prefill performance comparison changed.

Each engine reset state between cases and ran alone on the Mac. All used OmniCoder Q8_0 and FP16 K/V. The llama.cpp reference verified ordinary versus forced-FP32 Q8 projection kernels. LWIE used the strict FP32 hybrid path with vocabulary pruning disabled to read all 248,320 logits for the first generated token.

| Against llama.cpp with FP32 projections | LWIE | Normal llama.cpp |
| --- | ---: | ---: |
| Exact first greedy ID | 22/22 | 22/22 |
| Exact ordered top ten | 20/22 | 13/22 |
| Median per-case logit RMS error | 0.000843 | 0.006898 |

LWIE had lower RMS error than normal llama.cpp in all 22 cases. The stock and FP32 routes sometimes ranked candidates differently despite selecting the same first token. The result quantifies agreement with this numerical reference, not model quality. All cases reuse prefixes of five texts, and none measures continuation stability or production latency.

Local reproducibility materials are in `.tmp/lwie-prefill-diverse-logits/`: the scratch Rust corpus test, C++ probe, inputs, and the per-arm logits and logs.
