# Catch the MTP head up lazily; leave the tail-of-pass draft out

In the [two-proposer loop](2026-12-18-lwie-mtp-speculative-loop.md), every cycle sent a second command buffer that caught the head's K/V cache up on the kept positions, even when the lookup was doing the proposing and the head never drafted. On code-edit-store that fixed 1.6 to 1.8 ms per cycle made the loop 2 to 5% slower than the lookup alone.

What changed:

- **Lazy catch-up** ([`mtp_session.rs`](../../inference/src/mtp_session.rs)). Each cycle's pass, or plain step, is followed in its own command buffer by copies of its final normalized rows into a backlog ring of 1,024 rows (16 MiB, `BACKLOG_ROWS` in [`mtp.rs`](../../inference/src/mtp.rs)). The host keeps the kept IDs. The head catches up on the whole backlog in one batch only in the buffer where it drafts. A cycle sends a second buffer only for a rollback or a draft.
- **The ring's bound.** When the rows from the one before the oldest uncaught position to the next pass's last would not fit, the head catches up on the whole backlog at the start of that pass's buffer. Generations of 512 tokens never reached it.
- **The same cache.** The catch-up of a position reads the same ID and the same hidden row, copied bit for bit, so the head's cache and drafts are those of the eager catch-up.
- **Switch.** `LWIE_MTP_CATCH_UP=lazy|eager`; `lazy` is the default, `eager` runs the earlier code path unchanged.
- **Clock.** The console and the loop's statistics now report each second submission's encoding, commit-to-completion and GPU times.
- **The draft at the tail of the pass was not built.** Its measured saving is too small to repay the drafts it would waste.

## Exactness

- **Console.** `LWIE_SPECULATE=mtp` returned exactly the 512 dumped IDs on all five cases, with a serial prompt and with `LWIE_PREFILL=fp16`, with both `lazy` and `eager` (20 of 20 runs).
- **Measurement.** All 105 timed runs matched the dump, or for the deep passage the plain run.
- **Same cache, bound forced.** The ignored test `lazy_check::lazy_catch_up_leaves_the_eager_cache` ran 400 tokens of quijote-13 with eager catch-up, and with lazy catch-up on a ring cut to 12 rows (15 forced catch-ups). The IDs, every pass's source and verdict, the drafts and the head's K/V slots of all 415 positions were identical.
- **Unchanged tests.** The pass and rollback bit-identity tests (`speculate_check.rs`) pass unchanged.

## Speed

Expected before measuring: code-edit-store back to the lookup-alone rate, +2 to 5%; no change beyond noise where the head drafts in most cycles.

Conditions:
- **Build:** `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune,attention-chunked,speculative,mtp`, head `Qwen3.5-9B-Q8_0.gguf` at `high:131072`.
- **Session:** one per case, the prompt consumed serially with the head's catch-up and the state restored before each run.
- **Rounds:** 5 per case. Each round runs eager, lazy and eager again, in an order that rotates every round.
- **Figures:** tokens per second after the first token, median [min, max]. The difference is lazy against the eager run of the same round. A/A is the second eager run against the first. A difference below twice the largest A/A difference is "not shown".
- **Test:** `native_model::mtp::switch_measurement::mtp_measure_switch` with `LWIE_MTP_SWITCH=catch-up`.

| Case (context) | Tokens | Eager | Lazy | Lazy − eager | A/A | Result | Second buffers, eager → lazy |
| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| code-edit-store (1,542) | 512 | 136.11 [135.92, 137.96] | 139.02 [138.69, 142.70] | +2.09% [+1.75, +3.44] | −0.61% [−0.96, −0.47] | gain shown | 67 → 3 |
| python-3000 (3,000) | 512 | 78.71 [78.05, 80.39] | 79.21 [78.74, 79.90] | +0.39% [−0.61, +1.48] | +0.13% [−0.34, +0.81] | not shown | 118 → 104 |
| python-trite-upper (21) | 512 | 93.29 [92.91, 97.11] | 93.21 [93.00, 97.39] | +0.10% [−0.08, +3.05] | +0.17% [+0.00, +1.98] | not shown | 101 → 68 |
| quijote-13 (13) | 512 | 68.44 [68.33, 68.58] | 68.77 [68.65, 68.90] | +0.37% [+0.22, +0.85] | +0.07% [−0.06, +0.26] | not shown | 180 → 147 |
| quijote-3000 (4,252) | 512 | 84.36 [83.12, 85.59] | 84.41 [82.80, 85.29] | −0.07% [−0.39, +0.59] | −0.41% [−0.65, +0.54] | not shown | 121 → 78 |
| quijote-deep (3,097) | 60 | 48.65 [48.63, 48.72] | 48.70 [48.67, 48.83] | +0.07% [+0.02, +0.40] | +0.05% [−0.01, +0.32] | not shown | 31 → 30 |
| quijote-deep (3,097) | 512 | 88.63 [87.74, 90.11] | 89.94 [87.96, 90.84] | +0.81% [+0.25, +1.48] | −0.51% [−2.00, +0.49] | not shown | 118 → 75 |

Against the lookup alone on code-edit-store, in a session of its own (`LWIE_MTP_SWITCH=lookup`): lazy 146.13 [144.72, 157.41], lookup alone 145.71 [144.91, 156.23]. The lookup alone was −0.29% [−0.75, +2.06] against lazy, with A/A up to 3.01%, so no difference was shown. The code-edit gain is at the low end of the expectation: the eager loop's second buffers took 1.71 ms each, 3.1% of the run, and the lazy loop still sends 3 for rollbacks.

## The tail-of-pass draft

The idea was to draft at the end of the pass's own command buffer and use the draft when every proposal was accepted, saving the second submission in those cycles. Its saving is that submission's overhead, measured in the lazy loop at 512 tokens, per second submission:

| Case | Encoding | Commit to completion | GPU | Overhead beyond GPU |
| --- | ---: | ---: | ---: | ---: |
| python-3000 | 0.073 ms | 11.951 ms | 11.772 ms | 0.179 ms |
| python-trite-upper | 0.081 | 13.481 | 13.303 | 0.178 |
| quijote-13 | 0.070 | 6.781 | 6.599 | 0.182 |
| quijote-3000 | 0.074 | 8.703 | 8.474 | 0.229 |
| quijote-deep | 0.070 | 7.129 | 6.945 | 0.184 |

An empty command buffer takes 0.015 ms [0.012, 0.025] from commit to completion (300 submissions). So a merged buffer saves at most about 0.26 ms per cycle, counting the encoding as saved too.

| Case | Cycles fully accepted, then a draft | Saving if a perfect predictor drafted only in those | Cycles rejected, then a draft (tokens drafted) | Cost of drafting at the tail of those |
| --- | ---: | ---: | ---: | ---: |
| python-3000 | 54 | 14 ms, 0.22% | 34 (102) | 245 ms, 3.8% |
| python-trite-upper | 30 | 8 ms, 0.14% | 28 (128) | 307 ms, 5.6% |
| quijote-13 | 28 | 7 ms, 0.10% | 115 (270) | 648 ms, 8.7% |
| quijote-3000 | 24 | 6 ms, 0.10% | 39 (102) | 245 ms, 4.0% |
| quijote-deep | 20 | 5 ms, 0.09% | 35 (97) | 233 ms, 4.1% |

At 2.4 ms per drafted token, a tail draft of k tokens repays itself only when the pass is fully accepted with probability 0.90 (k = 1), 0.95 (k = 2) or 0.97 (k = 3). Among these cycles, full acceptance ran from 20% (quijote-13) to 61% (python-3000). Even a perfect predictor would gain 0.09 to 0.22%, below the end-to-end noise of 0.26 to 2.0%. The change was left out.
