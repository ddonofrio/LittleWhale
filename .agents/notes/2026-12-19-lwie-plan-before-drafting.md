# Plan the joint pass before producing drafts

Each live request chose a proposal source and a length. The
[shared loop](../../inference/src/sequences.rs) used to generate that
many predictions before choosing how many to verify across both lanes.
A 50,000-token code pair offered only 1,856 of 3,173 generated drafts.
The verifier never evaluated the others.

The loop passed the intended lengths to the same planner first and
generated only the chosen prefixes. It kept the original logical
offers for idle feedback and reused the plan once. The head caught up
from the accepted columns of the preceding pass even when its next
draft count was zero. One remaining lane could still take a plain step.

Three short code, prose and license pairs made the same 103 decisions
and emitted the same IDs. Drafts fell from 630 to 481. The
[regression](../../inference/src/sequences_speculate_check.rs) checked
uneven finishes, a stop ID, lookup and a near-capacity prompt. The
[seeded check](../../inference/src/mtp_paired_check.rs) checked both
plain output sequences and the exact number of offered drafts.

Ten alternating sets on two 512-token suffixes with 32 and 27 generated
IDs compared both changes separately and together. On the M5 Pro, with
paired projection sharing already enabled, planning first reduced the
median sum of head command GPU times from 61.77 to 48.20 ms. The median
paired saving was 13.56 ms, with 1.28 ms control noise. Without sharing,
the median saving was 21.08 ms. The 50 trials agreed on plans, output,
vocabulary counts, held rows and final state digests. Metal allocation
was unchanged. The GPU clock covered joint head commands. Whole-run
variation exceeded the sensitivity required for a throughput claim.
