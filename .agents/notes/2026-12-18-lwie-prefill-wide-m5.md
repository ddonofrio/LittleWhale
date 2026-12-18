# Use a wider LWIE prefill tile on M5 Pro

The opt-in prefill used a 64-row by 32-position FP32 projection tile on the
M5 Pro when the output row count was a multiple of 64. Smaller projections,
four-position tails, other devices, and steady-state generation kept their
previous schedules. The Q8_0 weights and dequantized FP32 operands were unchanged.

Three alternating CLI pairs on the 3,000-input-token Python fixture measured
10.530 s median with the 32-row tile and 9.905 s with the wider tile
(5.9% lower time to first token). All 21 generated IDs and output bytes matched.
For 33, 513 and 3,000 input IDs, the two tiles also produced identical live
recurrent state, active K/V cache bytes, and first-token logits in both FP16
and FP32 cache configurations. This was equivalence against the previous
blocked path, not a claim of bitwise identity with serial arithmetic.

Eight-group tile variants did not consistently beat the 64-by-32 tile across
both FFN shapes in the synthetic tests. Dense CPU FP32 was slower than the
packed GPU path in isolation (about 2.4 TFLOP/s at 512 positions, without
charging for dequantization or coordination).

With the full opt-in generation configuration, the integrated CLI reached the
first token in 10.101 s in one run and matched all 21 continuation IDs and bytes.
