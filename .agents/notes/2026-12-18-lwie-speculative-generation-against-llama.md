# Compare LWIE's speculative generation with llama.cpp

The [generation runner](2026-12-18-lwie-generation-benchmark-runner.md) was run on the build with the [speculative step](2026-12-18-lwie-speculative-step.md) and `LWIE_SPECULATE=lookup` (features `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune,attention-chunked,speculative`, `LWIE_PREFILL=fp16`), against stock llama.cpp b13368 generating plainly, without its own speculation. Five alternated pairs per case, fresh processes, identical token IDs, 100 generated tokens; the rate counts the 99 tokens after the first.

| Case | LWIE, lookup speculation | llama.cpp, plain | LWIE vs llama.cpp, median (range) |
| --- | ---: | ---: | ---: |
| Don Quixote, 13 IDs of context | 32.22 tok/s | 31.91 | +1.1% (+0.8% to +1.5%) |
| Don Quixote, 3,000 IDs | 34.24 tok/s | 31.47 | +8.7% (+8.6% to +8.8%) |
| Python, 21 IDs | 66.44 tok/s | 31.92 | +108.2% (+108.0% to +108.5%) |
| Python, 3,000 IDs | 78.01 tok/s | 31.50 | +147.7% (+146.5% to +149.9%) |

LWIE returned llama.cpp's 100 IDs on the four cases with each prefill mode (serial, hybrid and fp16) while speculating, so the speculative step also continues correctly from a blocked prefill. On the long Python case one run took 31 passes for 100 tokens, 22 of width 4 and 9 of width 8, with 69 of 120 proposed tokens accepted (3.19 tokens per pass). On Don Quixote the lookup proposer has almost nothing to offer, and the rate stays within about 2% of plain generation at 13 IDs. The merged tree passed 178 Rust tests with default features and with the full feature set.

This compares against llama.cpp generating plainly. llama.cpp can also speculate, with the multi-token-prediction head of the base model; that comparison, at equal lengths, is still to be run.
