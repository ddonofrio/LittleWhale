# Share the LWIE attention cache at long context

The optional [shared-cache Metal kernel](../../inference/src/attention_shared.metal) stages a tile of 16 keys and values once for four query heads. It keeps the FP32 cache and each head's existing dot product and softmax operation order. The [inference guide](../../inference/README.md#optional-shared-kv-cache-reads) describes auto from 2,048 visible tokens, configurable thresholds, always and off. Builds without the feature retain the original behavior.

In the isolated four-layer Metal measurement at 1,900 tokens, the original and tiled medians were 2.549 ms and 2.021 ms. The [causal parity fixture](../../inference/tests/attention_shared_metal.swift) matched every FP32 output for twelve prefix lengths with a poisoned future suffix. The full CLI also matched the output IDs and bytes for three short Quijote pairs and a pair each at 512 and 1,900 input tokens.

With one resident OmniCoder-9B Q8_0 and alternating 48-step continuations from the same state, five repetitions per mode produced identical IDs at each context. Median post-first throughput was 30.24 vs 30.48 at 512 (forced), 27.32 vs 28.35 at 1,900 (forced), and 27.27 vs 28.12 at 2,048 (auto). The last comparison is against off with the three prior Q8_0 features enabled in both modes. These results are for decode, not prefill.
