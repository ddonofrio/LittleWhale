# Add the LWIE generation benchmark runner

The [generation runner](../../inference/tests/benchmark_generation.py) compared greedy generation of LWIE and stock llama.cpp b13368 on identical token IDs, in fresh processes, with no chat template and 100 generated tokens. It reused the AC-power, process and campaign-lock checks of the [prefill runner](2026-12-18-lwie-prefill-benchmark-runner.md). Its steps tokenized the four cases, checked which LWIE prefill modes returned llama.cpp's 100 IDs, measured A/A noise for each engine, and ran alternated LWIE/llama.cpp pairs. A step wrote a summary only when every run passed its checks. The rate counted the 99 tokens after the first, from each engine's own clock of that phase; time to first token was reported separately. [Unit tests](../../inference/tests/test_benchmark_generation.py) covered log parsing, pairing, mode choice and the summary refusal.

llama.cpp has no command that takes token IDs, so a [probe](../../inference/tests/llama_generation_probe.cpp) ran it with its library defaults: full Metal offload, FP16 K/V, automatic Flash Attention, and the stock tools' warm-up decode before the prompt. The [Don Quixote fixture](../../inference/tests/fixtures/quijote_3000.txt) held the opening of Part One from Project Gutenberg ebook 2000 (public domain); its first 3,000 LWIE IDs formed the long prose case.

## Baseline

LWIE used `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune`, `LWIE_PREFILL=fp16` and the default K/V sharing. The serial, hybrid and fp16 prefill modes all returned llama.cpp's 100 IDs on all four cases. Five pairs per case, medians with range:

| Case | LWIE tok/s | llama.cpp tok/s | LWIE vs llama.cpp |
| --- | ---: | ---: | ---: |
| Don Quixote, 13 IDs | 32.95 | 32.01 | +2.99% (+2.72% to +3.08%) |
| Don Quixote, 3,000 IDs | 27.41 | 31.56 | −13.12% (−13.87% to −12.89%) |
| Python, 21 IDs | 32.99 | 31.74 | +3.85% (+3.46% to +3.94%) |
| Python, 3,000 IDs | 27.29 | 31.51 | −13.38% (−15.05% to −11.66%) |

The A/A noise threshold, twice the median absolute paired difference, was 0.15% to 0.31% of the rate. At 3,000 IDs LWIE took 3.09 to 3.22 s to the first token against 2.89 to 3.02 s. The short-prompt first-token times were not comparable, because the probe warms llama.cpp up before the prompt and the LWIE CLI does not.
