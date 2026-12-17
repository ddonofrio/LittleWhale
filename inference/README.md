# Little Whale Inference Engine

LWIE is LittleWhale's embedded inference engine. The current Rust crate inspects the GGUF v3 tensor directory for the OmniCoder-9B target. It takes a reader and a file length and returns tensor locations and metadata without reading weights. It also reads the embedded Qwen vocabulary, merge ranks, token types and EOS ID.

Run the synthetic reader fixtures with `cargo test --manifest-path inference/Cargo.toml`. [The reader](src/gguf.rs) validates the Qwen3.5 architecture, Q8_0 and F32 tensor spans, and the data alignment. The format and block layout follow the [GGUF specification](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md) and [pinned GGML type definitions](https://github.com/ggml-org/llama.cpp/blob/15f00d21603db490f0a563b12e85080ae44a91d6/ggml/src/ggml.c). The reader is an independent implementation and has no runtime dependencies.

The byte-BPE core encodes individual pre-tokenized pieces and decodes each ordinary token to bytes. Qwen text segmentation, prompt formatting, weight loading and Metal execution are not implemented.

The [model binder](src/qwen35.rs) verifies the target embedding, output head and 32 layer layouts without opening tensor data.

The [scalar Q8_0 reference](src/q8.rs) decodes a packed row and computes its dot product for correctness checks. It is not the Metal inference path.

The [Metal source](src/q8_matvec.metal) and [launch contract](src/metal.rs) define a packed single-vector projection. A backend must still compile and dispatch the kernel before execution can be verified.

The [single-token recurrent step](src/delta_step.metal) updates the Qwen3.5 state in place. Its [scalar reference](src/delta.rs) describes the operation independently of Metal. The kernel expects normalized queries and keys and transformed gates; it does not implement the rest of the recurrent layer.

The [single-query attention kernel](src/attention_step.metal) works over the causal prefix without a device-memory logits buffer. Its [scalar reference](src/attention.rs) computes attention and applies the output gate for one head. Cache management, normalization and rotation are separate.

The [weight placement plan](src/weights.rs) keeps tensor bytes packed in device-sized buffers and aligns tensor bindings without padding individual Q8_0 rows. This step computes addresses only.

The [recurrent convolution](src/conv_step.metal) uses a three-slot raw-history ring and writes activated values back into the QKV workspace. The [reference](src/conv.rs) exercises second-token carryover and wraparound.

[Recurrent input preparation](src/delta_inputs.metal) normalizes Q/K in place and writes one decay/beta pair per value head. The update kernel reuses each pair across all its rows.

[Recurrent output gating](src/delta_output.metal) applies head-local RMSNorm and SiLU(z) in a single pass in the same workspace, before the final recurrent projection.

The [standalone Metal parity test](tests/delta_output_metal.swift) checks the real 32 × 128 launch and all output slots with synthetic data. On a Mac where GPU execution is available, run `swift inference/tests/delta_output_metal.swift inference/src/delta_output.metal` from the repository root. This checks the shader and dispatch contract, not the Rust host or model inference.

The [two-token recurrent mixer fixture](tests/delta_chain_metal.swift) joins the convolution, input preparation and recurrent update in one GPU command buffer. Run `swift inference/tests/delta_chain_metal.swift inference/src` on a Mac with Metal available. It checks outputs, raw history and final state without weights or a model server.

[Attention input preparation](src/attention_inputs.metal) combines weighted RMSNorm and partial text RoPE. It leaves the query gate unchanged and updates the projected key directly in its cache slot; [the cache slot contract](src/attention_inputs.rs) defines the offset and causal prefix.

The [two-token attention fixture](tests/attention_chain_metal.swift) checks distinct K/V slices, the causal prefix, the Q-to-KV head boundary, intact gates and a nonzero rotary position. Run `swift inference/tests/attention_chain_metal.swift inference/src` on a Mac with Metal available. It uses synthetic projected Q/K/V, not model weights or the Rust host.

[The Rust attention dispatch sequence](src/attention_dispatch.rs) orders the projections, head preparation, attention and output projection for a serial Metal encoder. It binds projections directly to current K/V slots and inserts barriers between dependent stages. Native encoder implementation and execution remain separate.

[The Rust recurrent dispatch sequence](src/recurrent_dispatch.rs) uses the same encoder contract to order the Gated DeltaNet mixer. It reuses the raw-history ring and layer state across tokens, with barriers between dependent stages. The recording test checks bindings and order without opening a Metal device.

The [Apple Silicon encoder adapter](src/native_encoder.rs) translates those schedules into Metal API calls through a [thin Objective-C bridge](src/native_encoder.m). It borrows prebuilt pipelines and buffers without submitting or waiting on the CPU. The model runner must still create those resources and own the command buffer.

The adapter builds one shader library and retains one pipeline per kernel during setup. A failed initialization reports the missing shader or Metal compiler diagnostic and releases any pipelines already created. No pipeline compilation occurs in the token path.

[The decode workspace planner](src/decode_workspace.rs) keeps state and caches separate for each layer while reusing mixer scratch across all layers. Reset clears the recurrent state and convolution history; each causal KV slot is written before it is read. The plan describes ranges only and allocates no Metal resources.

[Model binding](src/model_bindings.rs) resolves the tensor upload ranges and all 32 layer bindings into a single buffer table before generating tokens. Mixer dispatch does not need to look up weights by name or translate workspace buffer IDs.

[Residual normalization](src/residual_rms.metal) can fuse an addition to the persistent hidden vector with the following RMSNorm. One workgroup handles all 4,096 channels, with only eight partial sums shared across SIMD groups.

[The dense FFN](src/ffn_gate_up.metal) consumes packed gate and up rows together, reads each input activation once per row pair and writes only the SiLU-gated result. Its down projection reuses the packed matvec and the shared decode workspace.

[The hidden-vector forward schedule](src/forward.rs) encodes all 32 layers and the final normalization using an input embedding already in the hidden range. Its recording fixture checks two positions across all layers; embedding lookup, logits and command submission are separate.

[Token embedding](src/embedding.metal) binds only the selected packed Q8_0 row and expands it directly into the GPU hidden vector. The token sequence then immediately starts the 32-layer hidden-vector schedule.

[Greedy output selection](src/output.rs) projects the final vector over the vocabulary and reduces the scores to a single ID on the GPU. Ties go to the smallest token ID. The host does not need to copy back the logits.

[The Apple Silicon resident session](src/native_model.rs) reads GGUF payload directly into shared buffers sized using the device's actual limits. It processes prompt IDs in order, sends the vocabulary projection only at the last position, and waits once to read the selected ID. This is the intended execution path; full-model execution remains unverified.

On Apple Silicon, the [first-token console](src/bin/lwie.rs) accepts one plain ASCII word (one Qwen pre-tokenizer segment) or explicit token IDs. It does not insert a chat template or BOS:

```sh
cargo run --release --manifest-path inference/Cargo.toml --bin lwie -- /path/to/omnicoder-9b-q8_0.gguf --word hello
```

This command loads the model into GPU-visible memory. Run it only when the machine has a free inference window. For parity tests with an externally rendered prompt, use `--ids` with that exact token sequence. Successful output records input IDs, first generated ID and its decoded bytes when available.

Use `--max-tokens N` to feed generated IDs back into the same Metal session until EOS or the limit (default 1, maximum 256). For a raw prompt using ASCII letters, spaces and commas, pass `--text` and quote the prompt so the shell preserves whitespace. For arbitrary prompts use `--ids` with precomputed IDs. No chat template is applied.
