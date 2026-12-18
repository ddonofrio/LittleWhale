# Measure llama.cpp's own speculation as the reference for LWIE

Stock llama.cpp b13368 can speculate by itself with the multi-token-prediction head of the base model (`llama-speculative-simple --spec-type draft-mtp`). This entry records its generation speed on the five LWIE cases, so that LWIE's speculative generation is compared with the reference engine at its best and not only with its plain generation.

The model file was the OmniCoder-9B Q8_0 GGUF with the 15 head tensors of `unsloth/Qwen3.5-9B-MTP-GGUF` (Q8_0) added, every original tensor left byte-identical. The OmniCoder file turned out to carry the base Qwen3.5-9B weights: 398 of its 427 tensors are byte-identical to that file's, and the other 29 are small F32 vectors that differ by at most 0.4%. Greedy, full Metal offload, no chat template, one fresh process per run, each run alone on the machine. The rate is the tool's own "decoded N tokens in T seconds", which includes its first pass. For each case the draft length was the best of 1, 2 and 4 at 300 tokens; three runs per length.

| Case | Draft length | 100 tokens | 300 tokens | 512 tokens |
| --- | ---: | ---: | ---: | ---: |
| Python fixture, 3,000 IDs of context | 4 | 77.07 tok/s | 73.12 | 71.71 |
| Code edit, 1,542 IDs | 4 | 79.66 | 81.98 | 83.13 |
| Trite Python prompt, 21 IDs | 4 | 82.15 | 81.03 | 81.72 |
| Don Quixote fixture, 4,252 IDs | 4 | 40.76 | 58.87 | 65.59 |
| Don Quixote prompt, 13 IDs | 2 | 43.02 | 42.90 | 49.33 |

The spread of the three runs was below 0.5% in every cell. At 300 tokens the rates for draft lengths 1, 2 and 4 were 46.5, 59.2 and 73.2 on the Python fixture; 47.8, 62.1 and 81.9 on the code edit; 47.8, 61.4 and 81.0 on the trite prompt; 43.6, 51.3 and 58.3 on the Don Quixote fixture; and 42.5, 42.9 and 36.9 on the Don Quixote prompt. Without speculation the same engine generated 31.5 to 32.0 tokens/s on these cases.

Both Don Quixote outputs stop being new prose part of the way: the short prompt recites the novel and restarts it after about 284 tokens, and the fixture's continuation repeats one clause after about 87 tokens. The rise of their rates with length comes from that repetition.

LWIE with its lookup proposer alone, at the same date, generated 78.0 tokens/s on the Python fixture at 100 tokens and 57.0 at 512, 131 to 152 on the code edit, 66 to 71 on the trite prompt, and 32 to 34 on Don Quixote before the repetition. So the reference engine with its head was ahead of LWIE on the trite prompt, on long Python outputs and on prose, and behind it on the code edit. LWIE with the head was not yet measured when this was written.
