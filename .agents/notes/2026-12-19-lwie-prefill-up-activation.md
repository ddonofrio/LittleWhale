# Fuse the prefill up projection and activation

The [2,048-position FP16 up projection](../../inference/src/prefill_half.metal)
applied the activation to its FP32 accumulators and rounded each result
once into the up plane. The down projection consumed these half values
directly. The ordinary two-input FP32 activation and MTP feed kept their
existing gate-plane path. Stage profiles attributed the fused kernel to
`up_activate_12288x4096`.

The isolated rotating comparison on the M5 Pro saved 491.583 µs in the
cooperative kernel, with 59.716 µs worst measured deviation. The direct
store candidate missed its noise gate. Local raw data were recorded
under `.build/lwie/epilogue/balanced/`. The comparison established the
kernel-group effect. Full prefill throughput and process peak were
unmeasured for this change.

The existing [dense real-model regression](../../inference/src/native_model.rs)
first failed with zero up epilogues at 2,081 positions, then observed
0, 31 and 62 at 2,048, 2,081 and 4,151 positions. Its first IDs, full
FP32 logits and live recurrent and K/V state matched the raw path bit
for bit. The compact and disjoint workspace checks passed, including
the MTP feed at 2,048 and 4,096 positions. The local guarded red and
green evidence was recorded under `.build/lwie/epilogue/product/`.
