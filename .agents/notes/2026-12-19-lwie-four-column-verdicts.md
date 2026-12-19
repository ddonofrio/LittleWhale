# Filter vocabulary rows for three or four greedy verdict columns

The [grouped verifier](../../inference/src/sequences.rs) distinguished a
verdict from a request for all logits. The [four-column sweep](../../inference/src/vocab_pair.metal)
shared each high block across columns and each activation across four
rows. Each live column supplied an exact seed. The kernel evaluated
every row whose bound reached any corresponding seed, including ties.
It reused the existing logits storage and left full projection available
for sampling, unsupported widths and callers that needed every score.

[Dense controls](../../inference/src/spec_q8_check.rs) checked all live
winners, retained score bits, padding, ties and unsafe input.
[V19](../../inference/HYPOTHESES.md#round-0-evidence) recorded the
component measurements and the separate eight-column investigation.
