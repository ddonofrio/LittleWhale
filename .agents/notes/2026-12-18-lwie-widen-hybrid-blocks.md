# Widen LWIE hybrid prefill blocks for long prompts

Hybrid prefill on M5 Pro can now process up to 1024 prompt positions
per block for prompts above 1024 tokens. More positions reuse each
matrix pack and host/GPU hand-off without changing the resident
weights or arithmetic. The plan reserves about 132 MiB more shared
scratch only when needed. It retains the 512-position plan if the
larger allocation would exceed Metal limits or cannot be made, and
still uses the smaller block policy for shorter prompts. Blocked
Metal-only prefill and generation keep their existing paths.

In three alternating pairs with the same full-feature CLI and the
3000-token Python fixture, 512-position blocks took 8.832/9.263/9.235 s
and 1024-position blocks took 8.778/8.972/8.854 s to the first token.
The paired median improvement was 4.1%. All 3000 prompt IDs, 21 output
IDs and output bytes matched across those six runs. The final CLI
measured 8.300 s in a separate smoke run, with identical output.
The initial sweep found 1504- and 3008-position plans slower than
1024 in that run despite using more memory.

With the original GGUF, the hybrid path matched Metal-only blocked
prefill byte-for-byte in the live history, recurrent state, K/V cache
and full first-token logits at 257, 385, 509, 513, 1024, 1025, 1535,
2049 and 3000 input tokens, with both FP16 and FP32 K/V. The unit test
checks that the workspace fits every possible complete tail tile.
The Rust suites passed with all features and with only blocked
prefill enabled.
