# Apply accepted recurrent updates on the next state load

The [grouped speculative loop](../../inference/src/sequences.rs) gained
an opt-in deferred path. The default kept eager snapshots. Each speculative
[recurrence](../../inference/src/prefill.metal) recorded the original FP32
delta, normalized key, decay and raw convolution input. The next verification
applied accepted updates in order as it loaded the state. Two banks reused
[snapshot storage](../../inference/src/speculate.rs). Leaving a lane, reverting
to plain generation or returning the model flushed outstanding work. An
uncertain submission required a reset.

The real-model check forced different keep counts, reordered lanes, dropped
a lane, rejected an invalid ID, flushed and continued with a plain step.
Recurrent state, convolution history and greedy tokens matched independent
steps. Replaying only accepted updates reduced work on partially rejected
layers. All-accept and end-to-end effects remained unresolved, including
the final flush. See [D11](../../inference/HYPOTHESES.md#round-0-evidence).
