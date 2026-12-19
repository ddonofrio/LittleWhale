# Refine competitive columns in the eight-column verifier

The [verifier](../../inference/src/speculate.rs) used a shared high-plane
sweep and an exact seed per active column. At width eight each SIMD group
formed a mask over 32 rows. For each competitive column it recomputed
the score with the original Q8_0 dot. A row's owner wrote the result
over its own proxy. The verifier retained ties and fell back to complete
evaluation when an input was unsafe. Sixteen words of the last activation
held the norms and thresholds.

The [V27 checks](../../inference/HYPOTHESES.md#round-0-evidence)
replayed 101 passes. Across five reserved eight-column cases the production
selection saved 428–602 µs per GPU invocation versus the dense verifier.
The three- and four-column path retained its row-wide refinement after
a possible regression on one of its controls. The real model checks
reused a single load across widths and included a tie in only one column.
