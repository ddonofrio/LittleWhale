# Exclude padding from the per-request draft vocabulary

Two identical runs on one prediction head disagreed on which drafts
the verifier saw. The [context vocabulary](../../inference/src/mtp_session.rs)
rounded its row count up to a multiple of four for the GPU grid and
then used that padded count for selection and ID lookup. A row left
by the previous request could win. The observed outputs still matched,
but one sequence's plan and state changed.

The high-plane dispatch kept rounding its group count up. Both the
argmax and the ID lookup used the exact live length. The
[regression](../../inference/src/mtp_paired_check.rs) made the eighth
row the strongest, then verified that five, six and seven rows always
selected the best live token before the eighth became eligible again.
This was a correctness fix. The failed control supplied no timing result.
