# Test stacking the two LWIE FFN projections

The isolated probe combined the gate and up matrices into one taller FP16 projection with FP32 accumulation, then applied the same element-wise activation. Both arms operated on the same weights and activations. It did not change model storage or the published runtime. Unlike the [register-fused alternative](2026-12-18-lwie-fp16-ffn-profile.md), this version still wrote the matrix outputs to device memory, but used one matrix dispatch for the two projections.

Each arm was run seven times in alternating order after checking that every output float matched bit for bit. All times are isolated GPU medians; the input and both weights were already staged in FP16.

| Prompt positions | Separate projections | Stacked projection | GPU-time reduction |
| ---: | ---: | ---: | ---: |
| 384 | 3.270 ms | 3.199 ms | 2.17% |
| 1,024 | 8.491 ms | 8.419 ms | 0.85% |

The isolated saving was approximately 0.07 ms per two-projection pair. The stack would require retaining a second expanded FFN matrix concurrently, about 96 MiB of additional staging. That cost and the small saving did not warrant widening the published memory footprint. No motor or default changed. The [measured long-context gap](2026-12-18-lwie-verify-recurrent-prefill.md) remained open.
