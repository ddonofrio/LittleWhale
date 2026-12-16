# Little Whale Inference Engine

Status: design. This document does not describe a working backend.

## First supported configuration

LWIE is LittleWhale's embedded inference library. The first target is Apple Silicon M5 with Metal and the exact installed Tesslate OmniCoder-9B GGUF, `omnicoder-9b-q8_0.gguf`, from snapshot `c06117a99179f36962d782946970726b9fc9e533`. A bounded header read found GGUF v3, architecture `qwen35`, tokenizer `gpt2` with pre-tokenizer `qwen35`, 427 tensor descriptors reported by the header, and 9,527,501,120 file bytes. These observations are not an inference test or a checksum.

Implement the host, model logic and public API in Rust. Use Apple's Metal APIs and Metal Shading Language for the GPU kernels. Port only the relevant parts of llama.cpp and GGML, retaining attribution and notices for derived code. Pin the upstream revision before porting and record the origin of each port. Do not link the full llama.cpp runtime. This slice does not include other file formats, model architectures, quantization variants, GPU backends or platforms. Text generation comes first. Image input is not part of this slice unless added explicitly.

## Runtime boundaries

- **GGUF inspection:** read a bounded header and tensor directory with checked offsets, sizes, shapes and alignment. Never read or map weight data for inspection. Validate the actual tensor type inventory before choosing kernels: a Q8_0 file can include tensors stored in other types. Reject unsupported combinations before allocation, with the offending field or tensor identified.
- **Model execution:** implement the exact tokenizer and chat template, then the Qwen3.5 text graph. The graph needs both recurrent Gated DeltaNet state and attention KV state, as well as embeddings, normalization, feed-forward blocks, and the output projection. Prefill and decode must yield consistent state when a prompt is processed in chunks. Keep session state isolated and put generation and context limits in the host.
- **Metal:** keep the supported tensors in their stored form where practical. Implement and measure the kernel set required by the exact artifact, including Q8_0 matrix operations and the floating-point operations the graph needs. Avoid a full dequantized host copy. Select buffers and allocations only during an explicit load, account for weights, state and scratch separately, and unwind partial allocations on failure.
- **Embedded API:** expose an inspect call, a loaded-model handle and an independent generation session. Stream tokens with cancellation and distinct errors for unsupported files, insufficient memory and device failures. Keep the Rust library independent of UI and HTTP; put any Node bridge behind the host adapter and keep the Metal API inside the backend. External engines remain external providers.
- **LittleWhale:** add a dedicated **Inference** view. Selecting a file inspects it; **Load** explicitly opens a model; **Unload** releases it once generation has stopped. Route the loaded model through the existing host provider and gateway path so agents select it through Models. Keep file access and model handles on the host. Do not open a new public listener or fall back silently to an external provider.

## Delivery sequence

1. Confirm the full tensor directory and record the file identity, actual tensor types and pinned llama.cpp revision. Do not read the full file to hash it while the Mac is busy. Define the Rust interface and test parser error cases against tiny generated fixtures before using the large artifact.
2. Port tokenizer and template behavior, then Q8_0 and the necessary scalar operations, followed by attention, recurrent state, prefill and decode. Use small independent scalar fixtures as a correctness reference. Keep Metal-specific code behind its own boundary without implementing an unused backend.
3. Add the host adapter and Inference view against a fake backend first. Confirm the view never loads on open, errors do not claim readiness, stop/unload cancels cleanly, and existing external providers are unchanged.
4. With the Mac available, validate the actual artifact against a pinned llama.cpp Metal build: exact input token IDs for the same prompt bytes and template, numeric tolerances for selected logits, and a short greedy run. Gate on load, generate, cancel, unload and error recovery before measuring prefill speed, decode speed or peak memory. A UI demo is not evidence that the kernel implementation passed parity.

## Resource gate

Unsloth is serving the target model on this Mac. While that workload is active, use source inspection, drafting and edits only. Do not load or map the weights, call either inference backend, start model downloads or toolchain installation, compile the runtime or shaders, run benchmarks, or stop or change Unsloth. CPU and memory intensive verification waits until the maintainer makes the machine available. No compatibility or performance claim before validation.

## References

- [Exact model snapshot](https://huggingface.co/Tesslate/OmniCoder-9B-GGUF/tree/c06117a99179f36962d782946970726b9fc9e533) and [model architecture](https://huggingface.co/Tesslate/OmniCoder-9B)
- [GGUF specification](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md), [llama.cpp](https://github.com/ggml-org/llama.cpp) and [Metal](https://developer.apple.com/metal/)
- [Existing providers and model selection](providers-and-models.md) and [Web integration](../web/README.md)
