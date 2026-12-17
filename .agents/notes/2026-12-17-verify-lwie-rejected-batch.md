# Verify rollback after a rejected LWIE candidate

The opt-in verifier can checkpoint recurrent state and raw convolution history in GPU-visible scratch. If the first target mismatch is at candidate K, only the known prefix is kept. One Metal command restores recurrent state at K; logical KV length drops to the accepted prefix, and stale future slots are overwritten before a causal read can see them.

The Quijote model fixture injects space ID 220 at each proposed position after the known anchor, including the convolution ring wrap at position 15. It verifies all three rejection boundaries and full acceptance. The correction, following greedy ID and every exposed state value matched the sequential route.

This is rollback correctness, not a measured speculative speedup. Full checkpoints use up to 150.75 MiB for a four-position attempt. A real proposer and a measurement of accepted IDs per wall second are still needed; the console default is unchanged.
