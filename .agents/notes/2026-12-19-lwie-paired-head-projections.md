# Share the prediction head's projections across two draft chains

The [two-sequence pass](../../inference/src/sequences.rs) caught both
prediction heads up on the trunk's accepted rows before reusing those
planes as temporary storage. When two FP16-cache sequences both drafted,
the [head](../../inference/src/mtp_session.rs) projected two columns at
once for their common depth. Cache origins, attention, vocabularies and
draft slots stayed separate. A longer chain continued in the original
single-column path. The pass used the same command buffer and scratch.

The projection check matched 278,528 FP32 words bit for bit. On the Mac
mini M5 Pro, alternating the two complete schedules with four drafts and
two accepted positions per sequence took median GPU command times of
10.1445 and 6.4887 ms. The median paired saving was 3.6077 ms, with
0.5715 ms noise against the planned 0.640 ms limit. Metal allocation
remained 10,815,782,912 bytes. The measurement covered the head command,
including both catch-ups. A full generation run has additional costs.

The [regressions](../../inference/src/mtp_paired_check.rs) checked the
first draft, different origins, unequal lengths, mixed fallback to the
full vocabulary, cache bytes, pending and hidden rows, draft scores and
IDs. Two seeded requests returned the same 48 and 37 IDs as plain LWIE.
