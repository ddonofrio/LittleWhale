# Draft over a vocabulary per request

The head's vocabulary step was 1.41 ms of a drafted token's 2.4 ms: it scored the high planes of 131,072 rows. `LWIE_MTP_VOCAB=context:N` now scores a vocabulary per sequence instead: the first N rows (byte-BPE IDs follow merge order, so these are the frequent pieces) plus every distinct token of the sequence's prompt and output, at most 32,768 rows (N at most 16,384).

- **Where it lives** ([`mtp.rs`](../../inference/src/mtp.rs), [`mtp_session.rs`](../../inference/src/mtp_session.rs)): each sequence's head ranges gain the gathered high planes of its rows (2,304 bytes each) and their token IDs, 76 MiB per sequence. On the host there is the ID list and a 31 KiB membership bitmap. `start_vocab` fills it from the prompt and `observe_vocab` appends each new token between commands, copying its row from the trunk's output matrix. The vocabulary step runs the existing `lwie_vocab_high` over the gathered rows, the arg-max, and a new one-thread kernel `lwie_mtp_map` that turns the winning row into its token ID.
- **Fallback:** a draft outside the vocabulary is never proposed, so only acceptance can suffer. `judge_vocab` counts, per window of 64 judged drafts of a sequence, the rejections at a token the vocabulary did not hold; if they pass 10% of the window, the next window drafts over the full high planes, otherwise over the vocabulary, which keeps growing meanwhile. A first rule (5%, permanent) turned both sequences of the 50,000-token code pair to the full step during the run.
- **Policy:** the attention a lane adds is a table per reader, picked by `lane_table` and read by `lane_cost` (ms per position of context for 1 to 8 rows). `MATRIX_LANE_MS` applies where the matrix reader's rule (`LWIE_ATTENTION_MATRIX`, by default lanes of two rows or more from 2,048 positions) sends the lane: 1.30e-4 for the first row and 0.05e-4 for each further one (its coder's fit at 50,000). `SPLIT_LANE_MS` applies otherwise, from the chunked reader's split kernels at 0.819, 1.07, 1.82 and 3.11 ms per layer at 50,000 positions for 1, 2, 4 and 8 rows. `SERIAL_LANE_MS` applies with `LWIE_CHUNKED_READER=serial`: 2.02e-4 for the first row and 0.9e-4 for each further one. With rows nearly free in the attention, wider lanes and longer drafts become worth it at long context. The head's draft length is `draft_length`, which prices the pass with that lane's context (it is `carry_drafted` at short context, unit-tested).
- **Functions touched in `mtp_session.rs`:** `HeadSequence` and the new `DraftSubset`, `MtpHead::select`, `set_variants`, `encode_vocab` (the `Context` arm), `draft_cost`, the new `start_vocab`, `observe_vocab`, `judge_vocab` and `vocab_state`, and in `generate_mtp` the vocabulary's start and update. The joint loop of [`sequences.rs`](../../inference/src/sequences.rs) does the same per sequence.
- **Not done:** one launch for both sequences' drafts.

## Measurement

Written before measuring: the vocabulary step from 1.41 ms to about 0.2 to 0.3 ms for some 13,000 rows (30 MB at 215 GB/s, then launches), so a drafted token from about 2.4 ms to about 1.2 ms; acceptance within a few points of today's; at 50,000 tokens about 5% more tokens per second in all (drafting is about a seventh of a cycle there today).

Validated build plus `sequences,mtp`, `LWIE_PREFILL=fp16` (block-product prefill), `LWIE_MTP_PREFILL=empty` at 50,000, the chunked attention reader; one process per pair, prompts processed once, the state restored before each run, 512 tokens each. Head drafts are GPU times of one command (median of 5); rates are wall clock over both sequences' tokens. The same configuration run twice gave the same rate to 0.1% (42.28 and 42.24, 49.53 and 49.53): the outputs and decisions are deterministic.

**Time per drafted token (ms):**

| Context | Vocabulary | Rows | Vocabulary step | Head layer | Per drafted token (chain of 4) |
| --- | --- | ---: | ---: | ---: | ---: |
| 3,000 / 1,542 | `high:131072` | 131,072 | 1.41 | 1.04 / 1.00 | 2.45 / 2.41 |
| 3,000 / 1,542 | `context:8192` | 8,233 / 8,303 | 0.09 | 1.05 / 0.99 | 1.14 / 1.09 |
| 50,000 code | `high:131072` | 131,072 | 1.41 | 0.95 | 2.35 |
| 50,000 code | `context:8192` | 10,356 / 10,529 | 0.12 | 0.95 | 1.08 |
| 50,000 code | `context:16384` | 17,807 / 17,937 | 0.21 | 0.95 | 1.15 |
| 50,000 prose | `context:8192` | 11,972 / 12,024 | 0.14 | 0.96 | 1.09 |
| 50,000 prose | `context:16384` | 19,701 / 19,763 | 0.23 | 0.96 | 1.17 |

Building a vocabulary from a 50,000-ID prompt took 2.4 to 6.1 ms (gathering 10,000 to 20,000 rows of 2,304 bytes); each later token costs one row copy if new.

**Generation, two sequences speculating with the head, tokens per second in all, and head acceptance per sequence:**

| Pair | Vocabulary | Tokens/s in all | Head acceptance | Windows on the full step |
| --- | --- | ---: | --- | --- |
| python + code-edit-store, 3,000 / 1,542 | `high:131072` | 110.1 | 76.1% / (lookup) | |
| | `context:8192` | 111.6 | 72.2% / (lookup) | 0 / 0 |
| code-a + code-b `new`, 50,000 | `high:131072` | 49.5 | 77.5% / 74.2% | |
| | `context:8192` | 50.3 | 68.2% / 71.5% | 0 / 2 |
| | `context:16384` | 52.2 | 73.2% / 68.0% | 1 / 0 |
| prose-a + prose-b `summary`, 50,000 | `high:131072` | 42.3 | 59.3% / 62.9% | |
| | `context:8192` | 41.7 | 55.2% / 58.6% | 2 / 2 |
| | `context:16384` | 40.2 | 54.2% / 63.3% | 0 / 1 |

Plain in parallel on the same base: 36.9 on both pairs.

As expected, the draft vocabulary halved a drafted token (2.35 to 1.08 to 1.15 ms at 50,000). It cost 4 to 9 points of head acceptance, though, and with the chunked reader the cycle is long, so the net was +1.5% and +5.4% on code and −1.3% and −4.7% on prose. The gain should grow once the reader stops charging per row: then drafting is a larger share of a shorter cycle. Still, the lost acceptance is the cost to watch: a larger vocabulary (16,384 first rows) recovered some of it on code but not on prose. The default stays `high:131072`; `context:16384` is the setting to measure again with the matrix reader. One launch for both sequences' drafts was not done: the head's layer (0.95 ms) reads its 0.26 GB of weights per sequence, so two columns in one launch could save about 0.9 ms per drafted pair. That needs a multi-column version of the head's input stage, layer and vocabulary step.
