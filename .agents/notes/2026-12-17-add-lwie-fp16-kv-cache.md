# Add an opt-in FP16 K/V cache to LWIE

The `kv-fp16` feature stored only attention K/V in binary16, halving cache bytes per position from 4,096 to 2,048 for each K or V slot. It rounded normalized and rotated K and projected V after the FP32 projections. Both ordinary and shared-cache attention converted those values to FP32 for the existing softmax and accumulation order. Weight quantization, recurrent state, the default FP32 route, and the FP32 batch verifier stayed unchanged.

The [causal Metal fixture](../../inference/tests/attention_fp16_metal.swift) matched both FP16 readers bit for bit against the FP32 reader fed the same pre-rounded values, with poisoned future slots. The 100-token Quijote console run matched between automatic and forced shared reads. The FP16 Rust and all-feature suites and the documentation checks passed.

The [same 3,000-token Python fixture](../../inference/tests/fixtures/python_decode_3000.py) used the five previously validated generation options plus `kv-fp16`. Five alternating, exclusive Metal runs measured 99 decode steps per 100 generated tokens. As in the [previous benchmark](2026-12-17-compare-lwie-python-decode.md), LWIE warmed the GPU and restored its causal prefix state before timing. llama.cpp b13368 used its default FP16 K/V. Both engines received the same 3,000 IDs and generated the same 281 output bytes in each pair, excluding the comparator CLI's terminal line feeds. LWIE also returned the same 100 IDs as its earlier FP32-cache runs on this fixture. This is not a general output-equivalence claim.

| Configuration | Median decode |
| --- | ---: |
| LWIE FP32 K/V, previous benchmark | 27.393 tok/s |
| LWIE FP16 K/V, this benchmark | 27.558 tok/s |
| llama.cpp FP16 K/V, this benchmark | 31.784 tok/s |

LWIE FP16 was 13.20% slower than llama.cpp at the same cache precision in the paired comparison (range 13.52% to 13.04% slower). Its median was about 0.60% above the earlier LWIE FP32 session; that cross-session difference was not a paired precision A/B. The new cache saved 98,304,000 bytes for the eight attention layers over the 3,000 active positions. The option remains off by default. Local benchmark and parity output: `.tmp/lwie-kv-fp16.GgRoV3/`.
