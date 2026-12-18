# Feed the MTP head from the blocked prefill

The MTP head drafts from its own K/V cache, which must hold every position the trunk has consumed, and it fills that cache from each position's final normalized hidden state. The blocked prefill, in all three modes, computed only the K/V of its last layer, so that state never existed for the prompt and the head's cache started empty at the first generated token. A serial prompt fed it, but takes 90 s at 3,000 IDs.

What changed:

- **The last layer runs to the output norm when a head is fed** ([`prefill.rs`](../../inference/src/prefill.rs)). The query projection, attention, output projection and FFN of the last layer run, and the key preparation switches from `PrefillKeys` to `PrefillPrepare`, whose key arithmetic is the same. Without a head nothing changes; without the `mtp` feature the feed's type has no value, so the tests fold away.
- **A batched catch-up per block** (`Workspace::encode_head`). One new kernel, `lwie_mtp_prefill_input` in [`mtp.metal`](../../inference/src/mtp.metal), writes `[RMSNorm(embedding)·enorm, RMSNorm(h)·hnorm]` into an 8,192-wide plane laid over the block's `activated` plane. Row r reads the hidden state of row r − 1, and row 0 reads the head's pending row. Then the block's own projection path computes `eh_proj` (8,192 to 4,096), the attention norm, the head's K and V, `PrefillKeys` with the head's key norm at the absolute rotary position, and the cache pack. The FP16 mode intercepts these projections as it does the trunk's. The block's last hidden state goes to the pending row.
- **Hooks in the serial tail** ([`native_model.rs`](../../inference/src/native_model.rs), [`native_hybrid.rs`](../../inference/src/native_hybrid.rs)). `NativeModel::greedy` became `consume(tokens, head)`. Its serial steps, in the plain encoder and in the hybrid executor, catch the head up on each position before the step and keep its hidden state after, as `shadow_greedy` does. A prompt below 17 IDs is consumed serially with the head fed.
- **Switch.** `LWIE_MTP_PREFILL=feed|empty` ([`mtp_session.rs`](../../inference/src/mtp_session.rs), `PrefillHead`); `feed` is the default, `empty` runs the earlier path unchanged. The console prints the setting.

## Exactness

- **The trunk is untouched.** The ignored test `prefill_feed_check::blocked_prefill_feeds_the_head_without_changing_the_trunk` checks, for `blocked`, `hybrid` and `fp16` at 13, 20, 40, 50, 300, 600 and 1,100 IDs of the Python fixture, that feed and empty leave bit-identical recurrent state, K/V slots of all 8 attention layers and first token, and generate the same 100 IDs. Together the lengths cover a serial-only prompt, a padded tile alone, full tiles, four-wide blocks with serial steps, a 288-position hybrid block, 512 blocks and a 1,024 hybrid block.
- **Every position once, in order.** The same test logs each catch-up's first position and count: they tile 0 to the prompt length with no gap or overlap. The head's slots are filled with NaN first, and none is left; the slot after the prompt stays unwritten.
- **The head's cache against a serial prompt.** The largest difference over all slots, for keys of magnitude up to 18.2 and values up to 45.8:

  | Mode | Keys | Values | Pending row |
  | --- | --- | --- | --- |
  | 13 IDs (serial in every mode) | 0 | 0 | 0 |
  | `blocked`, `hybrid`, 20 to 1,100 IDs | 3.9e-3 to 1.6e-2 | 7.8e-3 to 1.6e-2 | 1.5e-4 to 8.8e-4 |
  | `fp16`, 300 IDs | 5.9e-2 | 7.0e-2 | 4.6e-3 |
  | `fp16`, 600 IDs | 0.21 | 0.28 | 1.3e-2 |
  | `fp16`, 1,100 IDs | 0.37 | 0.94 | 5.1e-3 |

  These are the last bits of FP16 slots in the FP32 modes and the FP16 operands of the `fp16` mode. In every one of those runs, the head's accepted and carried counts over 100 generated IDs equal those after the serial prompt.
- **Console.** `LWIE_SPECULATE=mtp` returned exactly the dumps' 512 IDs on all five cases with `LWIE_PREFILL=serial`, `blocked`, `hybrid` and `fp16`, feeding by default (20 of 20). The deep prose case gave the same 512 IDs in all four. The head's counts were the same in all four modes, and equal to the serial prompt's.
- **Suites.** Default features 72 passed; the full set 121 passed, on top of the run-time capacity change. The documentation checks passed.

## Speed

Expected before measuring: under `LWIE_PREFILL=fp16` the rate rises to the serial prompt's, about +5% on python-3000 and +10% on python-trite-upper; the time to the first token grows by less than 0.1 s at 3,000 IDs.

**Rate, in-session instrument** (`prefill_feed_check::measure_prefill_feed_rate`). Build: the full feature set, head at `high:131072`, lazy catch-up, `LWIE_PREFILL=fp16`. One session per case: each prefill runs once and its state is restored before every run. There are 5 rounds of feed, empty and empty again, in rotating order. Tokens per second after the first token, median [min, max]; the difference is paired within a round; A/A is the second empty run against the first.

| Case (context) | Tokens | Empty | Feed | Feed − empty | A/A |
| --- | ---: | ---: | ---: | ---: | ---: |
| code-edit-store (1,542) | 100 | 129.64 [128.38, 134.24] | 130.00 [127.82, 135.14] | +0.25% [−1.18, +0.67] | −0.34% [−1.16, +0.62] |
| | 512 | 139.78 [138.20, 144.89] | 138.63 [137.81, 145.58] | −0.16% [−3.32, +0.62] | −0.28% [−1.39, +0.34] |
| python-3000 (3,000) | 100 | 88.93 [88.46, 89.30] | 88.71 [88.27, 89.06] | +0.03% [−1.15, +0.49] | −0.12% [−1.29, +0.80] |
| | 512 | 77.16 [75.88, 78.93] | 79.75 [79.22, 82.22] | **+3.45%** [+3.29, +4.39] | +0.11% [−0.87, +0.26] |
| python-trite-upper (21) | 100 | 85.51 [85.03, 86.18] | 96.68 [96.50, 97.50] | **+13.14%** [+12.85, +13.60] | −0.21% [−0.79, +1.17] |
| | 512 | 90.52 [90.23, 91.56] | 93.95 [93.27, 95.13] | **+3.25%** [+2.82, +4.45] | −0.27% [−1.08, +0.64] |
| quijote-13 (13) | 100 | 44.76 [44.45, 44.90] | 46.88 [45.72, 47.20] | **+5.01%** [+2.14, +5.85] | −0.11% [−0.65, +0.76] |
| | 512 | 67.16 [66.91, 67.22] | 68.97 [68.80, 68.99] | **+2.63%** [+2.58, +3.11] | +0.01% [−0.08, +0.25] |
| quijote-3000 (4,252) | 100 | 43.68 [43.63, 43.89] | 44.95 [44.41, 45.03] | **+2.60%** [+1.81, +2.94] | −0.04% [−0.40, +0.38] |
| | 512 | 85.53 [84.90, 86.18] | 87.30 [86.98, 88.30] | **+2.44%** [+1.99, +2.77] | −0.12% [−0.45, +0.13] |
| quijote-deep (3,097) | 100 | 52.60 [52.16, 52.88] | 53.46 [52.94, 54.05] | **+2.12%** [+0.77, +2.53] | +0.07% [−0.97, +0.51] |
| | 512 | 90.78 [89.83, 91.28] | 92.85 [92.02, 93.91] | **+2.44%** [+2.20, +2.88] | +0.20% [−0.66, +0.29] |

The head's passes at 512 tokens went from 130 to 118 on python-3000 and from 107 to 100 on python-trite-upper. Code-edit-store never uses the head, and python-3000 at 100 tokens is carried by the lookup, so neither changes. quijote-13 gains because the old path left the head empty under blocked prefill even for a 13-ID prompt consumed serially. The gains are below the +5% and +10% expected at 512 tokens, but in the expected direction. They reach the serial prompt's head statistics exactly.

**Time to the first token** (`prefill_feed_check::measure_prefill_feed_cost`). Warm session per case, `fp16`, 7 rounds of feed, empty, empty again in rotating order. Wall time of the prefill call in ms, median [min, max]:

| Case (context) | Empty | Feed | Feed − empty | A/A | Of which the last layer alone |
| --- | ---: | ---: | ---: | ---: | ---: |
| quijote-13 (13) | 371.6 | 373.8 | +2.5 [−6.3, +8.8] | −1.9 [−7.0, +4.7] | serial; not shown |
| python-trite-upper (21) | 197.2 | 202.9 | +5.7 [+4.8, +7.4] | −0.8 [−1.6, +1.3] | |
| code-edit-store (1,542) | 1,381.4 | 1,437.4 | +55.9 [+53.3, +60.5] | −0.8 [−7.2, +3.9] | +45.4 [+38.6, +48.2] |
| python-3000 (3,000) | 2,791.2 | 2,916.3 | **+125.1** [+112.5, +155.4] | +2.1 [−6.1, +10.8] | +114.7 [+99.0, +123.5] |
| quijote-deep (3,097) | 2,999.6 | 3,131.4 | +136.3 [+120.1, +166.0] | +3.6 [−37.3, +82.4] | |
| quijote-3000 (4,252) | 4,056.5 | 4,265.1 | +209.8 [+179.5, +249.4] | −4.1 [−28.0, +17.1] | +171.6 [+138.0, +178.8] |

The last column comes from a test-only switch that completes the last layer without the catch-up (separate sessions). **The 0.1 s budget was not met.** The feed costs 4.5% of the prefill at 3,000 IDs, and about 90% of that is the last layer, which a prefill without a head skips: one of 32 layers, and an attention layer whose cost grows with the context. The batched catch-up itself costs about 10 ms at 1,542 and 3,000 IDs, against 0.57 s row by row. No exact feed can cost less than the last layer, because the head's input is that layer's output.

**End to end the feed pays only for short prompts or long answers.** The decode time it saves, from the medians above, minus its cost on the first token:

| Case (context) | 100 tokens | 512 tokens |
| --- | ---: | ---: |
| python-trite-upper (21) | +128 ms | +200 ms |
| quijote-13 (13) | +98 ms | +197 ms |
| python-3000 (3,000) | −128 ms | +90 ms |
| quijote-deep (3,097) | −106 ms | −11 ms |
| quijote-3000 (4,252) | −146 ms | −89 ms |
| code-edit-store (1,542) | −54 ms | −86 ms |

**At 50,000 IDs**, extrapolated, not measured: fitting a + b·n² to the cost at 1,542 and 4,252 IDs gives 0.0289 ms per ID and 4.8e-6 ms per ID², about 13.5 s at 50,000. A second estimate assumes the last layer costs 1/32 of the prefill's linear part and 1/8 of its quadratic part, both from the same fit of the prefill itself. It gives about 8 s, against a prefill of about 97 s. The batched catch-up itself grows linearly, to about 0.17 s; done row by row after the prefill it would take about 9.5 s, and it would still need the last layer's output. At a gain of 2.5% in rate, the feed repays 8 s only after some 16,000 generated tokens at 20 ms each. Feeding only the last positions, or only below a prompt length, was not built.

`feed` stays the default, as the rate gain was the stated criterion; the table above is the case for a length rule.

The console's fresh-process figures are in the report `T3-prefill-feeds-the-head.md` of the contest's working folder. That instrument's A/A noise was up to ±5.5% on the rate and ±0.5 s on the first token, too coarse for these effects.
