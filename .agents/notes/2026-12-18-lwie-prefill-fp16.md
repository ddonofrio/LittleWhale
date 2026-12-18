# Add explicit FP16 operand staging to LWIE prefill

On the M5 Pro, `LWIE_PREFILL=fp16` uses Metal TensorOps with FP16 projection operands and FP32 accumulation. The kernel expands the original Q8_0 blocks and converts activations into temporary buffers before a projection. Stored Q8_0 weights, the K/V policy, and single-token generation kernels are unchanged. Strict hybrid FP32 remains selectable, serial remains the default, and FP16 is never selected silently.

The benchmark rotated three fresh processes per mode and context, with the same OmniCoder Q8_0 GGUF and FP16 K/V. Time to first greedy ID excludes model loading and tokenization. FP16 staging is inside the measured section.

| Prompt IDs | LWIE FP16 | llama.cpp stock | llama.cpp FP32 Q8 projections | First ID |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 4,336.0 ms | 2,732.53 ms | 7,602.25 ms | 727 |
| 6,000 | 8,565.5 ms | 5,688.29 ms | 15,318.60 ms | 12,237 |

This mode narrows the stock gap to approximately 1.59× and 1.51× latency, respectively. It does not yet reach stock latency. Two more direct GPU approaches returned the same first ID at 3,000 but took 6.49 s with both operands staged in threadgroup memory and 5.38 s when only weights were staged there. Neither is included. These are exploratory single runs, not pooled into the balanced measurements.

The first ID matched the strict hybrid implementation on the tested fixture prefixes and continuation case. FP16 does change logits and is not an output-equivalence mode. The comparison and scope are distinct from the original [strict FP32 results](2026-12-18-lwie-prefill-handoff.md).

Eight real cache/fixture cases agreed on the first token with strict
hybrid, including an existing prefix and both FP16 and FP32 K/V formats.
Per-case full-vocabulary RMS logit differences were 0.00168 to 0.00638.
The largest observed individual difference was 0.09249. These are
diagnostics on the fixed fixture, not an output-quality limit.
