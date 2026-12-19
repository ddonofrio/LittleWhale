# LWIE samples with the recommended parameters and speaks the chat format

LWIE only ever picked the highest score and took bare prompts, while the model's authors recommend sampling and a chat format with a thinking setting, and greedy runs on bare prompts were seen to loop. A new opt-in Cargo feature, `sampling`, added both ([README section](../../inference/README.md#sampling-and-the-chat-format)); greedy stayed the default.

- **Parameters.** [OmniCoder-9B's model card](https://huggingface.co/Tesslate/OmniCoder-9B): temperature 0.6, top-p 0.95, top-k 20, presence penalty 0. [Qwen3.5-9B's card](https://huggingface.co/Qwen/Qwen3.5-9B), thinking mode on precise coding: the same with min-p 0 and repetition penalty 1. Neither repository's generation configuration sets sampling values. These are `Params::recommended`.
- **The chain** ([`sample.rs`](../../inference/src/sample.rs)) is llama.cpp b13368's, in its order: penalties, top-k, top-p, min-p, temperature, draw. Temperature comes last, so top-p judges the untempered scores. Tests compared its distribution with a whole-vector implementation of the chain on synthetic scores, enumerating the probabilities.
- **Exact top candidates on the GPU** ([`select_top.metal`](../../inference/src/select_top.metal), [`vocab_prune.rs`](../../inference/src/vocab_prune.rs)). The decode step's pruned projection first seeds itself with four candidates, as greedy selection does, and lists every exact score at or above the smallest seed. When those settle the top-p cut for every value the unlisted scores could take, the token is drawn from them. Otherwise a second command buffer selects again from the same high-plane scores with all the candidates the chain needs. A speculative pass position selects from its full scores. Penalties may only lower scores, and with a penalty on, the selection returns one extra candidate per ID in the penalty window.
- **Speculation.** The draw at absolute position `p` uses a number derived from the seed and `p` alone. For a seed, `lookup` and `mtp` speculation therefore return exactly the IDs of plain sampled steps.
- **Chat format** ([`chat.rs`](../../inference/src/chat.rs)): the GGUF's template written out for an optional system message, one user message, tool declarations and the thinking setting, tokenized as llama-server tokenizes it. The text and the IDs equal llama.cpp b13368's on the ten [fixtures](../../inference/tests/fixtures/chat). The console gained `--chat REQUEST.json` and `LWIE_SAMPLING`.

Measured on the M5 Pro, GPU time of the selection alone after a decode step (60 interleaved rounds, median), against today's arg-max selection (2,979 us with its pruned projection; the A/A pair differed by 0.2 us):

| Selection | GPU us | Paired difference, us (min, max) |
| --- | ---: | ---: |
| decode step, 4 seeds (first selection) | 2,973 | -4.6 (-72, 136) |
| decode step, 20 seeds in one go | 3,993 | +1,014 (946, 1,222) |
| decode step, 40 / 64 / 128 seeds | 4,773 / 5,554 / 5,976 | +1,793 / +2,576 / +2,997 |
| second selection, 20 / 64 candidates | 1,324 / 2,897 | (added only when needed) |
| full scores (pass position), any k up to 128 | 39.5 | +32.7 (30.3, 33.8) over arg-max's 6.4 |

Generation with the recommended parameters, seed 20261219, 512 tokens, plain sampled steps against the lookup loop and the lookup-plus-head loop in one session per case (5 rotating rounds, median tokens per second, then the paired difference against plain). Every run returned the first plain run's IDs. The A/A pair differed by at most 0.3 tok/s.

| Prompt (context) | Plain | Lookup (+diff) | Lookup + head (+diff) | Head acceptance | Second selections |
| --- | ---: | ---: | ---: | ---: | ---: |
| code-edit-store (1,542) | 32.90 | 148.4 (+115.6) | 146.5 (+113.7) | lookup only | 0.0% |
| python-3000 (3,000) | 32.08 | 50.2 (+18.1) | 64.7 (+32.6) | 245/403 | 28% |
| python-trite-upper (21) | 32.83 | 69.6 (+36.9) | 100.9 (+68.4) | 215/286 | 18% |
| quijote-13 (13) | 32.21 | 69.5 (+37.4) | 81.9 (+49.6) | 66/182 | 43% |
| quijote-3000 (4,252) | 30.82 | 34.4 (+3.6) | 38.6 (+7.8) | 97/296 | 84% |
| chat-game (368) | 32.92 | 40.4 (+7.5) | 83.1 (+50.1) | 392/529 | 8.9% |
| chat-gpl (345) | 32.88 | 36.3 (+3.4) | 65.2 (+32.3) | 333/565 | 15% |

Within 512 tokens, counting the first character from which a 120-character stretch repeats an earlier one: greedy output repeated on quijote-3000 (from character 357), python-trite-upper (890) and quijote-13 (1,013, the whole opening again). Sampled output did not repeat on quijote-3000. It repeated on quijote-13 (640, near-duplicate lines) and python-trite-upper (1,331). On python-3000 it repeated from 251, after it emitted `<|endoftext|>` and went on, since the tests stop only at the length. Both chat requests answered with a short thought and a well-formed `write_file` call, sampled and greedy.
