# Run the model's own MTP head as a draft proposer in LWIE

The speculative step needs a proposer for text that does not repeat its context. Qwen3.5-9B ships a multi-token-prediction (MTP) head, one extra decoder layer of 15 tensors. Run in stock llama.cpp b13368 on OmniCoder, it accepted 93 to 100% of first drafted tokens on Python and 65 to 86% on Don Quixote. It cost 5.5 to 6.5 ms per drafted token there. The OmniCoder GGUF does not carry the head. The base Qwen3.5-9B Q8_0 GGUF does, and it holds the same weights.

What changed:

- **Feature.** The opt-in Cargo feature `mtp` implies `speculative`. The default build and every other feature keep their behavior.
- **Reader.** [`mtp.rs`](../../inference/src/mtp.rs) reads a second GGUF through the engine's bounded directory reader, takes only the 15 `blk.32.*` head tensors by name, and refuses a missing tensor or a wrong shape or type, naming the tensor. The head uses the trunk's resident embedding and output matrix.
- **Plan.** The same file places the head's weights with the trunk's placement rule and in the trunk's `split-ffn` and `ffn-down-tile` layouts. It also places the head's own work ranges: a K/V cache in the trunk's slot layout, the residual, the output row, the pending hidden state and the drafted IDs.
- **GPU half.** [`mtp_session.rs`](../../inference/src/mtp_session.rs) is a child module of the resident session. It follows llama.cpp's `graph_mtp`. The input is `eh_proj · [RMSNorm(embedding)·enorm, RMSNorm(h)·hnorm]`. One attention block follows, built from the trunk's attention dispatch, residual RMS kernel and FFN dispatch. Last come `RMSNorm·shared_head_norm`, then the trunk's vocabulary selection. A chained draft feeds the head's output row back as the next `h`.
- **Kernels.** [`mtp.metal`](../../inference/src/mtp.metal) adds two kernels. One embeds a token whose ID is read from a GPU buffer, so a whole chain fits in one command buffer. The other copies a row.
- **Scratch.** The head computes in the trunk's decode scratch between trunk steps. It never writes the trunk's state, cache or selected token.
- **Catch-up.** For every position the trunk processes serially, the head runs its input stage and its K and V projections on the token and the previous final hidden state. The first position is paired with a zero state, as in the reference engine.
- **Entry points.** The speculative loop calls `encode_draft`, `encode_catch_up` and `encode_keep`.
- **Shadow drafting.** The console mode is selected with `LWIE_MTP_GGUF`, `LWIE_MTP_DRAFT`, `LWIE_MTP_VOCAB` and `LWIE_MTP_START`. It generates plainly and drafts after every step. It then replays the speculative loop over the recorded drafts with the existing simulator.
- **Vocabulary variants.** `exact`; `rows:N`, the exact arg-max of the first N rows (byte-BPE IDs follow merge order, so low IDs are the frequent pieces); and `high:N`, the high-nibble scores of the `vocab-prune` layout. They reuse the trunk's kernels with a shorter grid.
- **GPU time.** The Metal bridge gained `lwie_metal_gpu_seconds`, the GPU time of a completed command buffer.

## Acceptance

Conditions: the build `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune,attention-chunked,speculative,mtp`, with `LWIE_ATTENTION=legacy`, the dumps' reader. The prompt IDs of the five dumps were consumed serially, and 512 tokens were generated with 4 drafts per step. The head came from `Qwen3.5-9B-Q8_0.gguf`. In every run the generated IDs equalled the dump's 512 IDs.

The table shows mean tokens per pass for draft lengths 1 to 4, over the first 301 output tokens. That is the reference engine's window of 300 generated tokens plus the first. The first-position column is the n = 1 acceptance. The reference figures are the M2 report's D.3 table.

| Case | Variant | First position | n=1 | n=2 | n=3 | n=4 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| quijote-13 | llama.cpp | 0.756 | 1.76 | 2.01 | 2.11 | 2.13 |
| quijote-13 | exact | 0.744 | 1.744 | 2.000 | 2.083 | 2.113 |
| quijote-13 | high:131072 | 0.685 | 1.685 | 1.899 | 1.987 | 2.000 |
| quijote-13 | rows:65536 | 0.657 | 1.657 | 1.875 | 1.935 | 1.961 |
| python-trite-upper (21) | llama.cpp | 0.974 | 1.97 | 2.89 | 3.85 | 4.69 |
| python-trite-upper | exact | 0.961 | 1.961 | 2.857 | 3.797 | 4.688 |
| python-trite-upper | high:131072 | 0.961 | 1.961 | 2.857 | 3.750 | 4.688 |
| python-trite-upper | rows:65536 | 0.948 | 1.948 | 2.830 | 3.659 | 4.412 |
| code-edit-store (1,542) | llama.cpp | 1.000 | 2.00 | 2.97 | 4.00 | 4.84 |
| code-edit-store | exact | 0.987 | 1.987 | 3.000 | 4.000 | 4.918 |
| code-edit-store | high:131072 | 0.987 | 1.987 | 3.000 | 4.000 | 4.918 |
| code-edit-store | rows:65536 | 0.961 | 1.961 | 2.885 | 3.704 | 4.688 |
| python-3000 | llama.cpp | 0.967 | 1.97 | 2.88 | 3.62 | 4.42 |
| python-3000 | exact | 0.974 | 1.974 | 2.885 | 3.659 | 4.478 |
| python-3000 | high:131072 | 0.961 | 1.961 | 2.885 | 3.659 | 4.412 |
| python-3000 | rows:65536 | 0.961 | 1.961 | 2.885 | 3.614 | 4.286 |
| quijote-3000 (4,252) | llama.cpp | 0.858 | 1.86 | 2.52 | 3.16 | 3.58 |
| quijote-3000 | exact | 0.852 | 1.852 | 2.500 | 3.125 | 3.488 |
| quijote-3000 | high:131072 | 0.829 | 1.829 | 2.521 | 3.093 | 3.529 |
| quijote-3000 | rows:65536 | 0.829 | 1.829 | 2.439 | 3.030 | 3.371 |

The exact head agreed with the reference engine within 0.09 tokens per pass and 1.3 points of first-position acceptance on every case. Other variants measured on the same runs:

- **`high`** (all rows). Within 0.07 of exact on every case.
- **`rows:131072`.** Equal to exact on the three code cases, and 0.02 to 0.10 lower on Quixote.
- **`rows:32768`.** Lost up to 0.6 tokens per pass on Python and 0.63 on quijote-3000.

## Catch-up

With `LWIE_MTP_START=generated`, the head's cache started empty at the first generated token, so the prompt never fed the head. Draft length 4, exact, window 301:

| Case | Full catch-up | Empty start |
| --- | ---: | ---: |
| quijote-13 | 2.113 | 2.098 |
| python-trite-upper | 4.688 | 4.348 |
| code-edit-store | 4.918 | 3.093 |
| python-3000 | 4.478 | 3.750 |
| quijote-3000 | 3.488 | 3.297 |

The head loses most where it would copy from the prompt. So the blocked prefill should hand the head the final normalized hidden state of every prompt position, so that the head's K/V of the prompt can be computed. That was left for a later decision.

## Cost of a drafted token

Expected before measuring:

| Piece | Expected | Reasoning |
| --- | ---: | --- |
| Head layer | about 1.0 ms | 258.6 MB of weights |
| Exact vocabulary, pruned | about 2.9 ms | as the trunk's |
| High plane, all rows | about 2.0 ms | 572 MB |
| `rows:65536` | about 1.0 ms | 285 MB |
| `rows:32768` | about 0.5 ms | 143 MB |

Instrument: command-buffer GPU time (`GPUEndTime − GPUStartTime`), each piece alone in its own command buffer, 21 rounds in alternating order. An A/A pair of one-token chains in every round gave a noise of 3 to 11 µs median and at most 0.17 ms. The test was `native_model::mtp::measurement::measure_draft_cost`. The state came from a shadow step after the prompt: 13 tokens of Don Quixote, and the 3,000-token Python fixture. The K/V cache was FP16.

The table gives medians in ms; the minima were within 0.05 ms of the medians.

| Piece | 13 tokens | 3,000 tokens |
| --- | ---: | ---: |
| Input stage and layer, 1 token | 0.96 | 1.04 |
| Catch-up, 1 position | 0.19 | 0.19 |
| Catch-up, 4 positions | 0.77 | 0.77 |
| Vocabulary, exact (pruned) | 3.32–3.36 | 3.05 |
| Vocabulary, high-plane all rows | 2.67 | 2.67 |
| Vocabulary, rows:131072 | 2.31 | 2.32 |
| Vocabulary, high:131072 | 1.41 | 1.42 |
| Vocabulary, rows:65536 | 1.16 | 1.16 |
| Vocabulary, rows:32768 | 0.59 | 0.59 |
| Chain of 1 / 2 / 3 / 4, exact | 4.28 / 8.58 / 12.87 / 18.04 | 4.09 / 8.45 / 13.08 / 17.19 |
| Chain of 1 / 2 / 3 / 4, high:131072 | 2.37 / 4.78 / 7.11 / 9.53 | 2.45 / 4.91 / 7.35 / 9.80 |
| Chain of 1 / 2 / 3 / 4, rows:65536 | 2.12 / 4.24 / 6.40 / 8.49 | 2.20 / 4.40 / 6.60 / 8.83 |

Comparison with the expectations:

- **Layer.** As expected.
- **Exact vocabulary.** 0.2 to 0.4 ms above the trunk's pruned selection.
- **High-plane scoring.** It ran at about 215 GB/s, below the projections' 290 GB/s, so it saves less than its bytes suggest.
- **Chain.** A chain costs k single drafts.
- **Resident memory.** The head added 271,354,128 bytes at a capacity of 3,100 positions with FP16 K/V: 258.6 MB of weights, 12.7 MB of cache and the work ranges.

`high:131072` keeps exact's acceptance on code and costs 2.4 ms per drafted token, against 4.1 to 4.3 ms exact. `rows:65536` costs 2.1 to 2.2 ms and loses 0.1 to 0.2 tokens per pass at n = 4.

Left for later:

- **Catch-up on the speculative pass.** A batched catch-up of a pass's accepted positions, with multi-position projections, is not built. It costs 0.19 ms per position row by row.
- **Catch-up on blocked prefill.** It is not built (see above).
- **Interface with the lookup proposer.** The head is not wired into `Proposer` (see the round's report).
- **Other selections.** Context-token row sets and a pruned exact selection over a row prefix were not tried.
