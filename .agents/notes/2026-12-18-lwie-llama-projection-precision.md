# Compare LWIE prefill at matched projection precision

The same Mac mini M5 Pro ran OmniCoder 9B Q8_0 and the checked-in Python
fixture with exactly 3000 prompt IDs. All runs used FP16 K/V. The native
LWIE CLI ran in hybrid mode with the full validated feature set, and
llama.cpp used the official b13368 release
([7b923e60a](https://github.com/ggml-org/llama.cpp/tree/7b923e60a)).
The Open-source reference was tested at its ordinary settings and with
a request for FP32 Q8 projection operands and accumulation. This is a
projection-precision comparison, not a claim that the two engines run
an identical graph or have identical runtime defaults.

| Mode | Three balanced runs (ms) | Median (ms) |
| --- | --- | ---: |
| LWIE hybrid FP32, 73215a38 | 8084.6, 8839.4, 8755.6 | 8755.6 |
| llama.cpp stock | 3033.49, 3098.00, 3102.17 | 3098.00 |
| llama.cpp, FP32 Q8 projections | 8177.43, 8300.35, 8160.38 | 8177.43 |

The runs used separate processes and interleaved orders
LWIE/stock/FP32, FP32/LWIE/stock and stock/FP32/LWIE. The times exclude
model load and tokenization. All nine runs selected the same first ID
(727). The stock mode logged `kernel_mul_mm_tensor_q8_0_f32`, which uses
half inputs. The forced mode logged `kernel_mul_mm_q8_0_f32_prec_f32`,
whose [pinned templates](https://github.com/ggml-org/llama.cpp/blob/7b923e60a/ggml/src/ggml-metal/kernels/mul_mm.metal#L3120)
use FP32 for both activations and dequantized weights. It accepted FP32
activation and accumulation requests on all 1494 observed Q8 matrix
multiply nodes. The original weights remained Q8_0; asking to change
their stored input type was rejected. This differs from merely
disabling TensorOps, which does not itself enforce FP32 operands.

A separate three-pair test used the same LWIE revision for a median of
7.9907 s. Relative to the balanced campaign above, LWIE is 7.1% slower
than the FP32-projection reference and 2.83 times the latency of normal
llama.cpp. Keep the paired measurements together when comparing.

## Reproduce the reference

Compile the [diagnostic probe](../../inference/tests/llama_prefill_probe.cpp)
against the public headers from the pinned commit and the matching
official macOS ARM64 dylibs. It requires no changes to the reference
binary, the model or the production LWIE crate:

```sh
clang++ -O2 -std=c++17 -I "$LLAMA_HEADERS" \
  inference/tests/llama_prefill_probe.cpp -L "$LLAMA_LIBS" \
  -lllama -lggml -lggml-base -Wl,-rpath,"$LLAMA_LIBS" -o /tmp/llama-prefill-probe
/tmp/llama-prefill-probe "$MODEL" "$IDS_FILE" stock
/tmp/llama-prefill-probe "$MODEL" "$IDS_FILE" fp32
```

Set `IDS_FILE` to the bracketed `input_ids` list printed by the verbose
LWIE CLI for the Python fixture, without the `input_ids=` prefix. The
probe takes the same 3000 IDs in both modes, submits up to 2048 IDs per
logical batch and uses 512-position microbatches. Run the engines in
sequence and check the pipeline names, accepted precision requests and
first token in each log before comparing times.
