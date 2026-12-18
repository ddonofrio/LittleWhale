# Compare LWIE and llama.cpp, both speculating with the MTP head

This is the comparison at equal means: LWIE with its [speculative step](2026-12-18-lwie-speculative-step.md) and both proposers (`LWIE_SPECULATE=mtp`: suffix lookup first, the [model's MTP head](2026-12-18-lwie-mtp-speculative-loop.md) when lookup declines), against stock llama.cpp b13368 speculating with the same head (`draft-mtp`, its best draft length per case, from the [reference entry](2026-12-18-llama-draft-mtp-reference.md)). Both engines ran one fresh process per run, alone on the machine, greedy, with the same prompts.

LWIE: commit `dd0dc106bc`, features `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune,attention-chunked,speculative,mtp`, `LWIE_PREFILL=fp16`, the head read from `Qwen3.5-9B-Q8_0.gguf`, the default draft vocabulary step. Three runs per cell; the rate counts the tokens after the first, from the engine's own clock. The spread of the three runs was below 1.5% in every cell.

| Case (prompt IDs) | Tokens | LWIE | llama.cpp with the head | LWIE ahead by |
| --- | ---: | ---: | ---: | ---: |
| Python fixture (3,000) | 100 | 85.88 tok/s | 77.07 | 11.4% |
| | 300 | 78.89 | 73.12 | 7.9% |
| | 512 | 75.69 | 71.71 | 5.5% |
| Code edit (1,542) | 100 | 124.91 | 79.66 | 56.8% |
| | 300 | 137.72 | 81.98 | 68.0% |
| | 512 | 135.80 | 83.13 | 63.4% |
| Trite Python prompt (21) | 100 | 84.64 | 82.15 | 3.0% |
| | 300 | 85.86 | 81.03 | 6.0% |
| | 512 | 85.25 | 81.72 | 4.3% |
| Don Quixote prompt (13) | 100 | 44.60 | 43.02 | 3.7% |
| | 300 | 46.12 | 42.90 | 7.5% |
| | 512 | 63.14 | 49.33 | 28.0% |
| Don Quixote fixture (4,252) | 100 | 43.41 | 40.76 | 6.5% |
| | 300 | 74.20 | 58.87 | 26.0% |
| | 512 | 82.08 | 65.59 | 25.1% |
| Don Quixote, Second Part (3,097) | 60 | 46.19 | 38.90 | 18.7% |
| | 100 | 52.77 | 42.37 | 24.5% |
| | 300 | 68.11 | 56.89 | 19.7% |
| | 512 | 86.03 | 64.50 | 33.4% |

LWIE was ahead in all 19 cells. The margin is small where the head does all the proposing and the output is short, and large where the lookup proposer has something to copy: the code edit, and the Don Quixote outputs once the model starts repeating itself (after about 284, 87 and 60 tokens). The new prose of the Second Part, before any repetition, is the 60-token row: 46.2 against 38.9 tokens/s. For llama.cpp on that case the table takes the best of draft lengths 1, 2 and 4 at each length, one run each.

## Exactness

- Every one of the 57 LWIE runs above returned the same IDs as plain greedy generation: the dumps for the first five cases, and a plain run of the same binary for the Second Part.
- The [generation runner](2026-12-18-lwie-generation-benchmark-runner.md), run with `LWIE_SPECULATE=mtp`, found llama.cpp's 100 IDs on its four cases with each prefill mode (serial, hybrid, fp16). Against llama.cpp generating plainly, five alternated pairs: 86.18 against 31.53 tokens/s on the Python fixture, 86.83 against 31.94 on the trite prompt, 45.12 against 31.96 on the Don Quixote prompt, and 38.81 against 31.51 on the first 3,000 IDs of the Don Quixote fixture.
- The merged tree passed 187 Rust tests with default features and with the full feature set.

## What this does not show

- The 60 tokens/s target is met on the Python and code cases and not on new prose, where the head is right at the first drafted position about three times in four and much less often after it.
- Under a blocked prefill the head's cache starts empty at the first generated token, because the blocked prefill does not produce the final hidden state of the prompt positions. In one session with the prompt consumed serially, the same build measured 82.2 tokens/s on the Python fixture at 512 tokens and 94.9 on the trite prompt, against 75.7 and 85.3 here.
- Time to the first token at 3,000 IDs stayed slightly behind: 3.02 to 3.10 s against 2.94 to 3.07 s.
- The speculative engine with the head takes about 348 MB more memory than the plain validated build.
