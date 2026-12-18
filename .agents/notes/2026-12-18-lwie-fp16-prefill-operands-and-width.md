# Test prefill operand reuse and narrower FP16 blocks

The experiments retained the same OmniCoder Q8_0 and the opt-in FP16 projection operands, FP32 accumulation, and FP16 K/V. They did not alter the published engine or change generation. Runs used the 3,000-ID Python fixture, with the exact ID sequence repeated at 6,000. Comparisons used alternating fresh processes. All candidate runs below matched the first greedy ID and output bytes.

| Experiment | Prompt IDs | Control median | Variant median | Paired improvement | Pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reuse staged FP16 input in adjacent projections | 3,000 | 3.166 s | 3.161 s | 0.21% | 4 |
| Reuse staged FP16 input in adjacent projections | 6,000 | 6.422 s | 6.420 s | 0.45% | 4 |
| Stage decoded Q8 weights inside the group, with prestaged FP16 input | 3,000 | 3.052 s | 6.058 s | -98.52% | 1 |
| Block width 512 instead of 1,024 | 6,000 | 6.754 s | 7.218 s | -6.98% | 2 |
| Block width 768 instead of 1,024 | 6,000 | 7.039 s | 7.198 s | -2.25% | 2 |

The input cache keyed the source buffer, offset, and shape and was invalidated when an unrelated dispatch could change the data. Its total gain was too small to keep. Direct conversion avoided a device-memory half-weight matrix but expanded the same Q8 values in separate threadgroups; the smoke run did not justify replication. Narrower blocks did not outperform the 1,024-position configuration.

## llama.cpp Flash Attention control

The [long-context comparison](2026-12-18-lwie-long-prefill-attention.md) showed llama.cpp selecting its TensorOps flash-attention kernel. The same b13368 binary was tested sequentially with default attention and the public API's Flash Attention override disabled, then in reverse process order. Projection selection, model, input IDs, context reset policy and FP16 K/V were unchanged. Each process loaded once and ran one cold and four warm requests. Every request returned ID 12,237.

| Process order | Default attention warm median | Flash Attention disabled warm median |
| --- | ---: | ---: |
| Default, disabled | 6.207 s | 6.010 s |
| Disabled, default | 5.525 s | 5.453 s |

The campaigns were not pooled. Disabling Flash Attention did not slow llama.cpp in either campaign, and absolute timings differed between campaigns. This control does not explain the LWIE gap or isolate the exact advantage of any individual kernel.
