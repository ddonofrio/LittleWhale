# Pair the split attention dispatch for short plain decode

The [grouped sequence pass](../../inference/src/speculate.rs) can issue the [FP16 split reader](../../inference/src/attention_chunked.metal) once for two ordinary one-token lanes when each has 64–384 visible positions. It shares the dispatch and uses disjoint regions in the existing partials allocation. Each lane keeps its own K/V cache, query, result and original FP32 chunk and merge order. The existing dispatch still serves other widths, contexts, reader selections and journal verification.

A Mac mini M5 Pro fixture checked 39 length pairs against the previous shader. Across the 19 eligible cases, sixteen alternating pairs per case measured a median GPU saving of 8.321–10.953 µs per paired attention layer, with largest A/A and paired deviations of 0.649 and 0.779 µs. Output and bounds checks passed. This measures the reader kernels. The 50,000-position paired run does not take this route.

The real OmniCoder-9B Q8_0 test compares the grouped tokens, full logits, positions and every persistent byte with the route disabled. It crosses both length boundaries and exercises matrix, mixed-width and journal fallbacks. Existing native pipeline table tests cover the feature combinations with and without FP16 pairing.
