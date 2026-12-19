# Store each prefill activation over its own gate

Each [activation thread](../../inference/src/prefill.metal) consumed and
replaced a single gate. The four-position path wrote its result straight
to the gate plane. The direct FP16 path still wrote the half input for
the down projection. After the FFN finished, the head could use the
same plane for its concatenated inputs.

The [lifetime tests](../../inference/src/prefill.rs) distinguished head
concatenation from later preparation of the head's keys. The 2,048-position
workspace shrank by 96 MiB after [mixer sharing](2026-12-19-lwie-prefill-mixer-storage.md).
Independent blocked, hybrid and FP16 checks reproduced first IDs and
live state hashes, including head feed at 2,048 and 4,096 positions.
[P19](../../inference/HYPOTHESES.md#round-0-evidence) recorded the phases
and separate process peaks.
