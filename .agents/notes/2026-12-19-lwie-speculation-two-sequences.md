# Speculate for two LWIE sequences in one pass

LWIE served two requests in one pass, but only plainly; the reference engine speculates for both with the model's prediction head. With `sequences`, `LWIE_SPECULATE=lookup|mtp` now speculates for both sequences of the two-prompt mode.

- **Per sequence:** its suffix lookup, its acceptance estimates and, with `mtp`, its own head cache, pending row, drafted IDs, backlog ring and origin ([`HeadPlan::with_sequences`](../../inference/src/mtp.rs), `MtpHead::select`). The head's weights are shared. At a capacity of 51,200 with FP16 K/V each sequence's head ranges are 216 MiB (200 MiB of cache, a 16 MiB ring); the weights are 258.6 MB once.
- **The pass** ([`sequences.rs`](../../inference/src/sequences.rs), `speculate_sequences`): one lane per live sequence, its last token then its proposals; each sequence carrying proposals is snapshotted, the recurrent inputs archived, and a lane rejected in part is restored and replayed alone (`Scratch::encode_replay_lane`), leaving the other sequence as the pass left it. The token compared with each draft is the one the pass chose at that row, read from the pass's scratch, so the comparison stays with the choice of the token.
- **The head:** after a pass, one command buffer catches each sequence's head up on its kept positions from its lane's final rows and drafts for it (`MtpHead::encode_lane_tail`); a lone sequence with nothing to carry takes a plain step and the one-prompt tail.
- **The policy** ([`speculate.rs`](../../inference/src/speculate.rs), `plan_lanes` and `pass_cost`): the rows of each lane maximize expected tokens over predicted cost, where a pass costs `PASS_COST` of its total columns plus, per lane, `context × (2.19e-4 ms + 0.9e-4 ms × (rows − 1))` over a 31 ms step. With one lane at short context it is `carry` (unit-tested). Each sequence chooses lookup or head and its draft length as the one-prompt loop does.

## Exactness

- After eight passes mixing lanes rejected at the first proposal next to lanes accepted whole, both rejected, both accepted, a lone anchor next to a lane of seven, and both lane orders, each sequence's state, rings and K/V equal its plain steps alone bit for bit, as do the verdicts and the next plain step.
- The joint loop with `lookup` and with `mtp` returned each sequence's own plain greedy IDs alone (and the dumps') on python-3000 with quijote-13, python-3000 with quijote-3000 and code-edit-store with python-trite-upper, 512 and 384 tokens (the second sequence ends first).
- Every measured run below returned the reference IDs (the plain run of each sequence alone), at 3,000 and at 50,000 tokens.

## Measurement

Validated build plus `sequences,mtp`, `LWIE_PREFILL=fp16`, AC power, prompts processed once per process and the state restored before each run; 512 tokens each, rate after the first token; aggregate = 1,022 tokens over the time to the last token of either sequence. Expected before the runs: at 3,000, aggregate above plain parallel (59.7) by the speculative gain of each sequence; at 50,000, below the reference's 77.4 because every extra row reads the whole cache again.

**Pass time (ms, wall), lanes of 1, 2, 4 and 8 rows:**

| Contexts | One lane 1 / 2 / 4 / 8 | Two lanes (1,1) / (2,2) / (4,4) / (1,4) |
| --- | --- | --- |
| 3,000 and 1,542 | 30.8 / 33.0 / 34.9 / 53.9 | 33.1 / 35.7 / 55.3 / 54.4 |
| 50,000 and 50,000 | 41.1 / 48.1 / 59.9 / 90.7 | 54.1 / 66.3 / 100.8 / 84.4 |

**The chunked attention reader alone, one layer, GPU µs (chunk kernel + merge):**

| Context | 1 row | 2 rows | 4 rows | 8 rows |
| --- | ---: | ---: | ---: | ---: |
| 2,992 | 67 (48 + 14) | 96 | 158 | 287 |
| 49,992 | 1,376 (960 + 298) | 2,002 (1,581 + 367) | 3,236 (2,885 + 431) | 5,394 (4,822 + 553) |

At 50,000 the chunk kernel moves one row's K/V (205 MB) at 213 GB/s, and each further row costs about 0.6 ms more: every row reads the whole cache again, so 8 rows read 1.6 GB per layer at an effective 42 GB/s of distinct data.

**Generation, tokens per second in all:**

| Pair, context, head prefill | Plain parallel | Lookup parallel | Lookup, one after the other | MTP parallel | MTP, one after the other |
| --- | ---: | ---: | ---: | ---: | ---: |
| python + code-edit-store, 3,000 / 1,542, feed (2 rounds) | 60.1, 59.6 | 84.6, 86.8 | 81.8, 83.8 | 105.2, 108.0 | 102.6, 104.8 |
| python + quijote, 3,000 / 3,000, feed (2 rounds) | 59.5, 59.4 | 66.6, 70.1 | 46.8, 47.4 | 67.3, 67.8 | 56.1, 56.6 |
| code-a + code-b `new`, 50,000, empty | 36.9 | 37.3 | 25.1 | 49.6 | 44.7 |
| prose-a + prose-b `summary`, 50,000, empty | 36.9 | 36.5 | 25.3 | 41.8 | 35.0 |
| code-a + code-b `new`, 50,000, feed | 36.9 | 37.2 | 25.1 | 48.0 | 48.1 |

Head acceptance per sequence at 50,000: code 77.6% and 74.1% with `empty`, 79.7% and 80.2% with `feed` (whose prompts took 166 s instead of 149 s each); prose 59.0% and 63.5% with `empty`. The one-after-the-other MTP runs use the one-prompt loop (lazy catch-up); the joint loop catches the head up eagerly, in one buffer per pass. Llama.cpp with its head, two requests at 50,000: 77.4 (code) and 58.8 (prose).

At 50,000 an extra row of a lane costs about 4.5 ms, a ninth of a step, because the chunked reader reads the cache once per row, and the eight columns of a pass are shared by two lanes; that, not the weights, keeps two speculating sequences at 49.6 and 41.8, and with `feed` the joint loop only matches each sequence speculating alone one after the other (48.0 against 48.1). At 3,000 tokens a pair whose second sequence finishes early (code-edit-store) gains little over one after the other, because the other sequence then runs alone. A reader that reads the cache once for all rows of a lane is the next lever. The two sequences' draft chains still run one after the other: the head's input stage, layer and vocabulary step are single-column kernels.
