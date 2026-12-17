# Attribute the LWIE batch verifier before choosing an optimization

Step 2 of the [generation experiment plan](2026-12-17-plan-lwie-generation-experiments.md) measured widths 2, 4 and 8 with and without checkpoints on one resident OmniCoder-9B Q8_0. It restored the same recurrent state and retained the same causal KV prefix for seven alternating timing pairs per width. The test matched every candidate's output ID against serial greedy decoding. The diagnostic build enabled `batch-verify,split-ffn,kv-shared`; its short-context sequential control did not use the single-stream vocabulary filter or tiled FFN down.

| Width | Median without / with checkpoints (ms) | Dispatches without / with | With-checkpoint step / its 31.03 ms serial control | Checkpoint addition, paired median [range] (ms) |
| --- | ---: | ---: | ---: | ---: |
| 2 | 36.92 / 37.15 | 577 / 601 | 1.20× | 0.229 [0.198, 0.269] |
| 4 | 67.08 / 67.58 | 937 / 1,009 | 2.18× | 0.514 [0.416, 1.458] |
| 8 | 145.23 / 146.52 | 1,657 / 1,825 | 4.72× | 1.289 [1.258, 1.345] |

Separate commands used one Metal encoder per dispatch, resolving timestamps directly rather than repeating pure projections. Measured GPU command durations with checkpoints increased to 38.85, 69.96 and 149.99 ms with instrumentation. These stage durations are diagnostic. They do not measure memory traffic or prove that the shared projections are ALU-bound.

| Width | Mixer / gate-up / down / vocabulary (ms) | Per-position kernels (ms) | Checkpoint kernels (ms) | Unattributed (ms) |
| --- | ---: | ---: | ---: | ---: |
| 2 | 10.61 / 12.12 / 8.06 / 4.63 | 2.20 | 0.15 | 1.08 |
| 4 | 21.36 / 16.12 / 16.41 / 9.89 | 4.28 | 0.54 | 1.34 |
| 8 | 44.45 / 34.95 / 37.97 / 21.42 | 8.44 | 1.40 | 1.36 |

At width four, shared projections accounted for about 63.79 ms rather than the 38.2 ms estimated from isolated experiments. The 720 per-position dispatches explained about 4.28 ms, not the previously unexplained ~31 ms. Even adding the per-position, checkpoint and unattributed classes as a conservative remainder gives less than 10% at every width. The plan's gate closed batch optimization for this round. This does not establish a useful real proposer rate, reopen MTP, or recommend making changes to shipping decode.

Local receipts: `.tmp/lwie-generation-study.zc7biv/batch.log` (valid stage-counter length) and `batch-wall-only.log` (timing-only cross-check). The separate [single-position profile](2026-12-17-profile-lwie-validated-decode.md) still points to a direct alpha/beta fusion test.
