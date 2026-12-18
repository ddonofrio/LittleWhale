# Isolate first-request delay in LWIE FP16 prefill

The [retiled opt-in route](2026-12-18-lwie-prefill-fp16-tiles.md) was compared with stock llama.cpp b13368 and the same reference forced to FP32 Q8 projection operands. The benchmark used the [3,000-ID Python fixture](../../inference/tests/fixtures/python_decode_3000.py), repeated IDs at 6,000, the same OmniCoder Q8_0 and FP16 K/V. Timings excluded loading and tokenization. Each full cold comparison used three rotated rounds without overlapping model processes.

| Context IDs | LWIE FP16 | llama.cpp stock | llama.cpp FP32 projections | First greedy ID |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 3.764 s | 2.737 s | 7.600 s | 727 |
| 6,000 | 7.175 s | 5.765 s | 15.793 s | 12,237 |

The three LWIE cold 3,000 samples were 3.333, 3.764 and 3.863 s. This campaign was not pooled with the paired tile experiment. One stock llama.cpp control with `GGML_METAL_TENSOR_DISABLE=1` took 7.611 s at 3,000, still returning ID 727. That knob affected the backend, not just a single projection.

## Same resident model, fresh context

Each engine loaded the model once and ran the same 3,000 IDs five times with a fresh context and without prompt caching. Every run returned greedy ID 727. The warm comparison was one sequence per engine.

| Engine | First | Subsequent (s) | Warm median |
| --- | ---: | --- | ---: |
| LWIE FP16 | 3.763 s | 2.773, 2.834, 2.900, 2.940 | 2.867 s |
| llama.cpp stock | 2.735 s | 2.728, 2.783, 2.844, 2.890 | 2.814 s |

On the first LWIE request, Metal reported 2.712 s of GPU time versus 3.755 s from submit to completion. The difference was under 7 ms on the following requests; initial encoding was 1.898 ms. This identified first-use time outside the reported GPU execution interval, not its underlying cause. The warm difference was about 1.9% in this small sequence; the cold path remained slower.

## Rejected or unproven variants

- Prompt tile caps of 2,048 and 3,072 did not yield consistent wins at 3,000 or 6,000.
- Skipping half activation staging with the mixed-input tensor path cost about 23% at both lengths despite a matching first token. The other direct staging prototypes did not recover that loss.
- Explicit Metal residency moved 394–529 ms into the residency request. Across four fresh-process pairs the median paired end-to-end gain was 0.94%, with one regression and one unusually slow control. No stable material improvement was demonstrated. Setup was counted in the request, not hidden in model loading.
- A synchronous early submit at the 64th existing buffer barrier used a second command buffer, counted the first wait in the request, and kept first-token ID and bytes exact. Four fresh-process pairs went from 3.325 s to 3.363 s (median paired change -0.36%). The split did not resolve the cold gap.
- Fusing the two independent operand preparation dispatches kept first-token ID and bytes exact. Four fresh-process pairs went from 3.578 s to 3.541 s (median paired gain 0.55%, 2/4 faster). It was not integrated.
- Allocating only the two FP16 staging buffers as GPU-private did not change latency: 3.738 s to 3.737 s across four fresh-process pairs (median paired gain 0.02%); first-token ID and bytes matched. Model weight and cache storage were unchanged.

For cold comparison use the [rotated benchmark runner](../../inference/tests/benchmark_prefill.py) and select the FP16 prefill mode. The measurements in this note did not change the default runtime, generation, or stored weights.
