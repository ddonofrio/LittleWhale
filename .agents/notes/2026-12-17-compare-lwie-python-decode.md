# Compare LWIE and llama.cpp on a 3,000-token Python fixture

The [Python fixture](../../inference/tests/fixtures/python_decode_3000.py) parsed as valid Python and both tokenizers produced the same 3,000 input IDs. Its SHA-256 is `262b49c7bedaa035d788412a81ea03cde15dadfb1df8406c003469857e3d3cef`. Tests ran one engine at a time on the same M5 Pro, with the same OmniCoder-9B Q8_0 and 100 greedy output tokens. Rates count the 99 steps after the initial output token.

LWIE enabled `vocab-prune,ffn-down-tile,split-ffn,kv-shared,recurrent-gates-fused` with K/V sharing on auto and K/V stored in FP32. llama.cpp b13368 used Metal offload and no chat template. Its precision-matched pass used `-ctk f32 -ctv f32 --flash-attn on`; its independent stock-cache pass used the build's default FP16 K/V and automatic Flash Attention.

| Engine and cache | Median decode | LWIE relative to comparator, paired median [range] |
| --- | ---: | ---: |
| LWIE FP32 | 27.393 tok/s | — |
| llama.cpp FP32 | 24.991 tok/s | +9.66% [+9.37%, +9.79%] |
| llama.cpp default FP16 | 31.756 tok/s | −13.77% [−13.90%, −13.17%] |

Each comparator had five alternating pairs. All ten comparator runs emitted the same 281 output bytes as LWIE apart from the two line feeds appended by the comparator CLI. The full LWIE prefill gave 93.29 s to the first token, excluding model load; llama.cpp prompt evaluation medians were 3.13 s with FP32 and 3.06 s with default K/V. These first-token and prompt figures are separate from steady-state decode.

LWIE first decoded normally and saved the exact prefix state for the benchmark. For the paired runs it restored that state, warmed the GPU with 24 untimed decode steps, then restored the initial recurrent state and position before timing. The prefix KV slots did not change; the timed loop overwrote each suffix slot before consuming it. Each warmed run matched the actual prefill run's generated IDs; its 27.393 tok/s median was consistent with the original 27.324 tok/s decode. Cold snapshot runs were not included. No model precision or runtime behavior changed.

This strengthens the cross-engine evidence for this Python fixture. It does not complete the five-pair rerun of the separate original 3,000-token prose fixture or establish a workload-wide speed ratio. Local logs and comparison script: `.tmp/lwie-python-3000.UaL8ft/`.
