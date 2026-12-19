# Gather paired and speculative embeddings in one grid

The [grouped pass](../../inference/src/speculate.rs) gathered the live
token IDs from all lanes in one [indexed grid](../../inference/src/embedding.rs).
The prefill and generation paths shared the same ID validation and dispatch
code. The grid computed the first normalization except when a complete
cache hit supplied all the layer-zero projections.

A recording test checked two through eight columns, reversed request
order, the vocabulary endpoints, repeated tokens and rejection of an
invalid second lane before any dispatch. In the [P24 probe](../../inference/HYPOTHESES.md#round-0-evidence)
the normalized pair saved 0.947 µs of GPU work per invocation and the
raw pair saved 0.678 µs. The isolated test measured embedding only.
