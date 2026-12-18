# Separate Metal scheduling from FFN projection throughput

The runtime remained at `fc0c4eb7`. These diagnostics did not split the command buffer, change the shipped engine, alter its arithmetic or add an implicit warm-up.

## First use at 3,000 prompt IDs

Two fresh processes each loaded OmniCoder Q8_0 and ran five requests with the context cleared between requests. The runs used opt-in FP16 prefill, FP16 K/V and the same 3,000 IDs. All returned greedy ID 727. The existing completion wait read [Metal's host scheduling timestamps](https://developer.apple.com/documentation/metal/mtlcommandbuffer/kernelstarttime) and GPU start/end. The host samples bracketed the events in order and agreed with the independent Rust elapsed interval.

| Interval in the measured command buffer | First request | Following requests |
| --- | ---: | ---: |
| Host submission to driver scheduling start | 0.37–0.41 ms | 0.01–0.02 ms |
| Driver scheduling | 441–457 ms | 2.9–3.8 ms |
| Scheduling end to GPU start | 0.45–0.52 ms | 0.05–0.06 ms |
| GPU execution | 2,633–2,640 ms | 2,628–2,636 ms |
| GPU end to return from the wait | 0.10–0.12 ms | 0.10–0.13 ms |

The cold penalty reproduced in both processes during driver scheduling, not shader execution or wakeup after the GPU completed. The magnitude was lower than the [previous cold observation](2026-12-18-lwie-fp16-first-request.md). These timestamps do not identify a residency, compilation or other driver subphase.

## Isolated FFN comparison with the real upstream backend

A synthetic single-projection harness called the official b13368 GGML Metal backend directly. It selected `kernel_mul_mm_tensor_q8_0_f32`. The two implementations used the same deterministic Q8_0 bytes and Float32 inputs exactly representable in half precision; 36 sampled outputs matched a Float64 oracle exactly in every process. LWIE's timing included staging both operands and multiplying them. Each process warmed its pipeline once, then timed nine operations. For each shape, the process order was LWIE, GGML, GGML, LWIE.

| Matrix rows × inner dimension | Prompt positions | LWIE per-process wall medians (ms) | GGML per-process wall medians (ms) |
| --- | ---: | ---: | ---: |
| 12,288 × 4,096 | 512 | 2.84, 4.03 | 3.67, 3.80 |
| 4,096 × 12,288 | 512 | 4.05, 5.13 | 4.11, 3.97 |
| 12,288 × 4,096 | 1,024 | 5.93, 4.94 | 5.71, 5.81 |
| 4,096 × 12,288 | 1,024 | 5.29, 5.29 | 7.57, 7.61 |

These were end-to-end single-operation wall times, not individual GPU kernel times. The widths did not show a consistent upstream projection advantage. The stand-alone GGML graph used the non-fused output configuration, so the results do not explain its [measured whole-model advantage](2026-12-18-lwie-verify-recurrent-prefill.md). The relevant next comparison is an actual layer sequence, retaining production activation layout and fusion, rather than a new isolated tile geometry.
