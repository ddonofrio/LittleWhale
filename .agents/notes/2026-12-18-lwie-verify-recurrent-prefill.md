# Verify the published recurrent prefill against llama.cpp

The comparison used the [published paired-row FP16 prefill](2026-12-18-lwie-fp16-recurrent-row-pairs.md) at `fc0c4eb7`, stock llama.cpp b13368, the same OmniCoder Q8_0 and FP16 K/V, and the same 6,000 prompt IDs. Each process loaded once and ran five requests with the context cleared between requests and no prefix-cache reuse. The process order was LWIE, llama.cpp, llama.cpp, LWIE, without simultaneous model loads. Warm medians exclude the first request and model loading. Every request returned greedy first ID 12,237.

## Results

| Process order | LWIE first | llama.cpp first | LWIE warm median | llama.cpp warm median | LWIE warm gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| LWIE then llama.cpp | 6.445 s | 6.059 s | 6.592 s | 6.012 s | +9.66% |
| llama.cpp then LWIE | 6.803 s | 5.837 s | 5.905 s | 5.826 s | +1.35% |

The two process orders were reported separately. Differences between sessions do not measure an additional engine improvement. This comparison checks the published revision and does not change it.

## Direct Q8 follow-up

A separate synthetic probe tested a 64-row by 128-position tile with a 32-value K slice, the geometry derived from [llama.cpp b13368's constants](https://github.com/ggml-org/llama.cpp/blob/b13368/ggml/src/ggml-metal/ggml-metal-impl.h). The probe used its own implementation, did not change the stored model, and compared the values to a sampled Float64 reference of the intended FP16 operands.

| FP16 activation path, 1,024 positions | Published staged kernel | Local-Q8 variant |
| --- | ---: | ---: |
| FFN gate/up 12,288 × 4,096 | 4.042 ms | 5.427 ms |
| FFN down 4,096 × 12,288 | 4.262 ms | 5.821 ms |

Both paths in the table passed the precision check. A mixed-input candidate was excluded from timing after exceeding the selected error tolerance against the intended FP16-operand oracle. The local variant read the quantized weights directly and expanded them into threadgroup memory. It did not justify changing the published method.
