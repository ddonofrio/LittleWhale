# Prepare LWIE recurrent inputs

[Recurrent input preparation](../../inference/src/delta_inputs.metal) normalized the Q and K workspace in place and computed each value head's decay and beta once rather than evaluating decay in the state update. The scalar fixtures covered head-local normalization, stable gate limits and second-token state with distinct heads. Metal dispatch and parity were left for integration.
