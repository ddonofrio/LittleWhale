# Compare LWIE generation with llama.cpp after the chunked attention reader

The [generation runner](2026-12-18-lwie-generation-benchmark-runner.md) was run again on the build that adds [`attention-chunked`](2026-12-18-lwie-chunked-attention.md) to the earlier feature set (`prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune`), with `LWIE_PREFILL=fp16`, against stock llama.cpp b13368. Five alternated pairs per case, fresh processes, identical token IDs, 100 generated tokens; the rate counts the 99 tokens after the first. The runner's noise threshold was 0.15% to 0.31% of the rate.

| Case | LWIE before | LWIE with chunked attention | llama.cpp | LWIE vs llama.cpp, median (range) |
| --- | ---: | ---: | ---: | ---: |
| Don Quixote, 13 IDs of context | 32.95 | 33.07 tok/s | 32.11 | +2.99% (+2.88% to +3.04%) |
| Don Quixote, 3,000 IDs | 27.41 | 32.51 tok/s | 31.67 | +2.67% (+2.52% to +2.81%) |
| Python, 21 IDs | 32.99 | 33.25 tok/s | 32.03 | +3.84% (+3.44% to +3.95%) |
| Python, 3,000 IDs | 27.29 | 32.63 tok/s | 31.58 | +3.25% (+3.04% to +4.34%) |

LWIE went from 13% behind llama.cpp at 3,000 tokens of context to about 3% ahead, and it is about 3% ahead at every context length measured. The serial, hybrid and fp16 prefill modes all returned llama.cpp's 100 IDs on the four cases. Time to the first token at 3,000 IDs was 3.18 to 3.31 s for LWIE against 3.01 to 3.10 s for llama.cpp, which this change does not touch. The merged tree passed 166 Rust tests with default features and with the full feature set plus `speculative`.
