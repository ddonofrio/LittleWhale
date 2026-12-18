# Measure the full FFN sequence and upstream microbatch width

The [isolated projection control](2026-12-18-lwie-metal-scheduling-and-ffn-baseline.md) did not establish an upstream FFN advantage. This follow-up measured gate, up, SwiGLU, and down together, then varied the real model's microbatch width in llama.cpp.

## Complete synthetic FFN

One process at a time ran a synthetic FFN on the same Metal device. Both engines used the same three Q8_0 matrices (4,096 hidden and 12,288 intermediate channels) and the same inputs exactly representable in half precision. LWIE staged each projection's operands and encoded the entire sequence in one command; ggml b13368 used the Metal SwiGLU and Q8 tensor kernels. After one untimed execution, each process timed nine full sequences. Process order was LWIE, ggml, ggml, LWIE.

| Positions | LWIE per-process wall medians | ggml per-process wall medians |
| ---: | ---: | ---: |
| 512 | 8.420, 8.434 ms | 8.724, 8.679 ms |
| 1,024 | 15.095, 15.092 ms | 17.900, 17.748 ms |

Thirty-six sampled final values were finite on each side. The largest cross-engine absolute differences were 0.0202 and 0.0197 respectively; this was not a bitwise equivalence test. The synthetic result does not establish that the real graph's FFN dominates the [whole-model gap](2026-12-18-lwie-verify-recurrent-prefill.md).

## Real model: same reference engine, two microbatch widths

Stock llama.cpp b13368 loaded OmniCoder Q8_0 with FP16 K/V and processed the same 6,000 prompt IDs. Each process loaded once and cleared context for three requests; warm entries below are the last two requests. All requests returned greedy ID 12,237. The sequence of independent runs was 512, 1,024, 1,024, 512.

| Microbatch | First process, warm | Second process, warm |
| ---: | ---: | ---: |
| 512 | 5.470, 5.470 s | 5.472, 5.500 s |
| 1,024 | 5.653, 5.659 s | 5.665, 5.664 s |

The default 512-wide reference was faster in this case. This did not imply 512 was optimal for LWIE, where [narrower blocks had already lost](2026-12-18-lwie-fp16-prefill-operands-and-width.md). No runtime change was made.
