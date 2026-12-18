# Avoid rescanning every byte-BPE neighbor after a merge

The tokenizer interns byte and merge symbols once. While encoding a
segment, a heap tracks valid adjacent pairs by rank and original position.
Each merge updates only its two neighboring edges; retired edges are
discarded when pulled from the heap. This preserves first-rank handling,
left-to-right ties, Unicode segmentation and the existing decode path.

The original OmniCoder tokenizer metadata produced identical IDs on
the 3000-token Python fixture, a mixed Unicode corpus and a 3720-byte
single segment. In three alternated CPU samples, median text encoding
went from 1.31 to 1.00 ms for the Python fixture, 1.12 to 0.66 ms for
mixed text, and 238.0 to 0.56 ms for the synthetic long segment. The
ordinary prompt improvement is small and lies before the model's
first-token timer. No tensor loading or model computation was involved.

Exhaustive short binary strings across rotated and overlapping merge
tables also matched a straightforward reference. The local metadata
test now checks the full Python fixture's token-sequence fingerprint.
