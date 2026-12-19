# Probe the GPU's integer matrix path for exact multi-position projections

Added a probe of Metal 4's tensor operations on the M5 Pro in [`inference/tests/microbench/`](../../inference/tests/microbench/imm_run.sh): [`imm.metal`](../../inference/tests/microbench/imm.metal) and [`imm.m`](../../inference/tests/microbench/imm.m) time `matmul2d` by operand type over synthetic Q8_0-shaped matrices next to the engine's exact float kernel `lwie_spec_down`, and check what each path computes; [`limbs.c`](../../inference/tests/microbench/limbs.c) measures on the CPU how accurately FP32 activations split into integer limbs reproduce a Q8_0 dot product. The question was whether exact-enough integer products on the matrix hardware could make wide speculative passes cheap. Engine code was not changed.

What exists: `int8 × int8 → int32` and `uint8 × uint8 → int32`, exact; no `int16`, no mixed-sign product, no integer product into float. `half × int8 → float` and `float × int8 → float` keep full FP32 bits. Tiles are at least 8 columns wide in a compute kernel.

Timing, FFN gate shape (12,288 × 4,096), 8 distinct 53.5 MB matrices per command buffer, GPU time per matrix, median of 9 rounds (max − min under 3%):

| Columns | Float kernel (positions) | int8, per-block scale stage | int8, no scales | half × int8, no scales | half × half, no scales |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.184 ms | | | | |
| 8 | 0.255 ms | 0.277 ms | 0.222 ms | | |
| 16 | 0.490 ms | 0.319 ms | 0.224 ms | | |
| 32 | 0.982 ms | 0.459 ms | 0.237 ms | 0.273 ms | 0.479 ms |
| 64 | | 0.847 ms | 0.252 ms | 0.303 ms | 0.505 ms |
| 256 | | | | 1.011 ms | 1.040 ms |

On the CPU, four 8-bit limbs with one power-of-two exponent per block of 32 and 8-way block accumulation matched the FP32 sum's error (RMS 0.80 to 0.89 of it); three limbs were 2.4 to 6 times worse and FP16 operands about 2,000 times worse. The activation vectors were assumed shapes, not hidden states.

The route was closed as measured. With four limbs a pass of 8 positions (32 columns) cost 2.5 single steps and 16 positions 4.6, against 1.38 and 2.66 for the float kernel on the same shape, and a plain step on the integer path cost 1.5. The integer products were not the bound: Q8_0's scale every 32 values forced a float stage per block, row and column that cost 0.22 ms at 32 columns and 0.60 ms at 64. For the blocked prefill, `half × int8` gave no more multiply-adds per second than the FP16 operands at 256 columns (both about 12.5 TMAC/s). The report is `.build/lwie/reports/T6-gpu-integer-matrix.md` (not committed). A cheaper scale stage was not tried.

A follow-up run (`imm fp32`, 2026-12-19) timed the FP32 operands of the tensor operations on the same shape. `float × int8` with no scales took 0.237, 0.281 and 0.527 ms at 8, 16 and 32 columns, about 3 × 10^12 multiply-adds per second once past the read; `float × float` with 4-byte weights stayed bound by its read (0.73 to 0.84 ms). `float × int8` with the per-block scale stage took 0.274, 0.379 and 0.824 ms, against 0.255, 0.490 and 0.982 for the float kernel. Adding `#pragma unroll` on the stage's element loop changed no time by more than 1%, because the loop bound is a run-time value. An FP32 pass with the scale folded into the weights therefore cannot fall below about 1.29 single steps at 8 columns, against 1.38 for today's kernel.

A last kernel, `imm_hand`, timed the hand-loaded FP32 form on the same shape. Each SIMD group loaded its Q8_0 bytes and scales, formed the exact FP32 weights s·q in a SIMD-group threadgroup tile, and multiplied them with `simdgroup_float8x8` against 8-column activation tiles read from device memory. It took 0.330 ms at 8 columns at best, against 0.254 for `lwie_spec_down`. At 16 columns it took 0.469 ms with one accumulator set, against 0.490, but the error was 2.4e−7 of Σ|terms| against 1.1e−8; with two sets it took 0.647 ms. Spreading the sum over 4 accumulator sets brought the error to 5.5e−8 but cost the most time. As written, the form beat neither the 0.235 ms target at 8 columns nor the 0.40 ms target at 16; it was not tuned.
