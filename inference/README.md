# Little Whale Inference Engine

LWIE is LittleWhale's embedded inference engine. The current Rust crate inspects the GGUF v3 tensor directory for the OmniCoder-9B target. It takes a reader and a file length and returns tensor locations and metadata without reading weights. It also reads the embedded Qwen vocabulary, merge ranks, token types and EOS ID.

Run the synthetic reader fixtures with `cargo test --manifest-path inference/Cargo.toml`. [The reader](src/gguf.rs) validates the Qwen3.5 architecture, Q8_0 and F32 tensor spans, and the data alignment. The format and block layout follow the [GGUF specification](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md) and [pinned GGML type definitions](https://github.com/ggml-org/llama.cpp/blob/15f00d21603db490f0a563b12e85080ae44a91d6/ggml/src/ggml.c). The reader is an independent implementation and has no runtime dependencies.

The byte-BPE core encodes pre-tokenized pieces and decodes ordinary tokens to bytes. The Apple Silicon console adds Qwen text segmentation and runs the model on Metal. It applies the model's chat format only to a `--chat` request in a `sampling` build (see [Sampling and the chat format](#sampling-and-the-chat-format)).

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

The [two-request suite](tests/suite50k/README.md) runs the contest's tests with two concurrent 50,000-ID chat prompts and provides clock-aligned plain greedy comparisons between stock llama.cpp and LWIE. The [compact report](tests/suite50k/README.md#matched-plain-greedy-comparisons) links each eligible comparison to its full measurements.

The [two-token attention fixture](tests/attention_chain_metal.swift) checks distinct K/V slices, the causal prefix, the Q-to-KV head boundary, intact gates and a nonzero rotary position. Run `swift inference/tests/attention_chain_metal.swift inference/src` on a Mac with Metal available. It uses synthetic projected Q/K/V, not model weights or the Rust host.

[The Rust attention dispatch sequence](src/attention_dispatch.rs) orders the projections, head preparation, attention and output projection for a serial Metal encoder. It binds projections directly to current K/V slots and inserts barriers between dependent stages. Native encoder implementation and execution remain separate.

[The Rust recurrent dispatch sequence](src/recurrent_dispatch.rs) uses the same encoder contract to order the Gated DeltaNet mixer. It reuses the raw-history ring and layer state across tokens, with barriers between dependent stages. The recording test checks bindings and order without opening a Metal device.

The [Apple Silicon encoder adapter](src/native_encoder.rs) translates those schedules into Metal API calls through a [thin Objective-C bridge](src/native_encoder.m). It borrows prebuilt pipelines and buffers without submitting or waiting on the CPU. The model runner must still create those resources and own the command buffer.

CPU access to shared Metal storage borrows bytes from the model’s owned buffer. The Objective-C accessor keeps its receiver alive for the call and releases the temporary reference on return.

The adapter builds one shader library and retains one pipeline per kernel during setup. A failed initialization reports the missing shader or Metal compiler diagnostic and releases any pipelines already created. No pipeline compilation occurs in the token path.

[The decode workspace planner](src/decode_workspace.rs) keeps state and caches separate for each layer while reusing mixer scratch across all layers. Reset clears the recurrent state and convolution history; each causal KV slot is written before it is read. The plan describes ranges only and allocates no Metal resources.

[Model binding](src/model_bindings.rs) resolves the tensor upload ranges and all 32 layer bindings into a single buffer table before generating tokens. Mixer dispatch does not need to look up weights by name or translate workspace buffer IDs.

[Residual normalization](src/residual_rms.metal) can fuse an addition to the persistent hidden vector with the following RMSNorm. One workgroup handles all 4,096 channels, with only eight partial sums shared across SIMD groups.

[The dense FFN](src/ffn_gate_up.metal) consumes packed gate and up rows together, reads each input activation once per row pair and writes only the SiLU-gated result. Its down projection reuses the packed matvec and the shared decode workspace.

[The hidden-vector forward schedule](src/forward.rs) encodes all 32 layers and the final normalization using an input embedding already in the hidden range. Its recording fixture checks two positions across all layers; embedding lookup, logits and command submission are separate.

[Token embedding](src/embedding.metal) binds only the selected packed Q8_0 row and expands it directly into the GPU hidden vector. The token sequence then immediately starts the 32-layer hidden-vector schedule.

[Greedy output selection](src/output.rs) projects the final vector over the vocabulary and reduces the scores to a single ID on the GPU. Ties go to the smallest token ID. The host does not need to copy back the logits.

[The Apple Silicon resident session](src/native_model.rs) reads GGUF payload directly into shared buffers sized using the device's actual limits. It processes prompt IDs in order, sends the vocabulary projection only at the last position, and waits once to read the selected ID.

On Apple Silicon, the [console](src/bin/lwie.rs) accepts a token limit followed by a raw Unicode prompt. Quote the prompt to preserve whitespace; no chat template or BOS is inserted.

```sh
cargo run --release --manifest-path inference/Cargo.toml --bin lwie -- /path/to/omnicoder-9b-q8_0.gguf 10 "En un lugar de la mancha, de cuyo nombre no "
```

Replace the count and prompt with `--interactive` to load the model once. At the `louie>` prompt, enter `N TEXT` for each independent request. The session keeps weights and pipelines, resets the model state between requests and releases memory on `/exit` or EOF. The output cap is 1,024 tokens. The executable also accepts `--ids` for exact token sequences, `--ids-file PATH` for a file of IDs (a JSON list or any separated list, for prompts too long for a command line), and `--tokenize-file PATH`, which prints a text file's IDs without loading the weights.

`LWIE_CAPACITY=N` sets the context capacity, the positions the session allocates. One-shot generation allocates what the prompt and the continuation need unless a larger capacity is set; the interactive session allocates 2,048 positions unless one is set. A 50,000-token prompt with 1,024 generated tokens runs at `LWIE_CAPACITY=51200`; there, with `kv-fp16`, the K and V of the eight attention layers take 1,600 MiB (4 KiB per position per layer), the rotation rows 12.5 MiB and the chunk partials of `attention-chunked` 12.7 MiB per query row (eight rows with `speculative`). The console prints `context_capacity` and, with `prefill-blocked`, the Metal bytes allocated after loading and after the prompt.

Read the [generation research log and round closeout](../.agents/notes/2026-12-17-lwie-generation-research.md) for measured results, negative experiments and open routes. The [next experiments](../.agents/notes/2026-12-17-plan-lwie-generation-experiments.md) derived from it are ordered steps, each with a decision gate.

## Experimental blocked prefill

Build with `prefill-blocked` and set `LWIE_PREFILL=blocked` to process known
prompt positions in layer-major blocks. The default `serial` mode and
single-token generation are unchanged. The command below uses the opt-in FP16
K/V cache and is a reproducible 3,000-input-token check:

```sh
prompt="$(cat inference/tests/fixtures/python_decode_3000.py; printf x)"
prompt="${prompt%x}"
LWIE_PREFILL=blocked cargo run --release --manifest-path inference/Cargo.toml \
  --features prefill-blocked,kv-fp16,kv-shared --bin lwie -- \
  /path/to/omnicoder-9b-q8_0.gguf 21 "$prompt"
```

The [embedding grid](../.agents/notes/2026-12-19-lwie-prefill-embedding-grid.md)
reads up to 256 token IDs per launch. The trunk keeps the residual and
computes its first RMS normalization as it reads those embeddings. A head
feed loads raw embeddings for its own input preparation. In a stage profile,
the first normalization is part of the block's embedding time.

For complete FP16 blocks of 2,048 positions without a head feed, the
[attention projections](../.agents/notes/2026-12-19-lwie-attention-input-staging.md)
convert the normalized rows to half once. K and V use the same staged input
as Q. The last layer needs just K and V. Other widths and tails keep
separate conversions.

The feature reuses one scratch buffer for the positions in a block and one
packed projection matrix at a time. The mixer uses the
[gate and up storage](../.agents/notes/2026-12-19-lwie-prefill-mixer-storage.md)
before the FFN projections start. The standalone FP32 activation
[overwrites its gate](../.agents/notes/2026-12-19-lwie-in-place-prefill-activation.md).
The fused FP16 route writes the rounded activation in the up plane.
The head can reuse the gate plane for concatenated inputs after the FFN.
The two changes save 241.5 MiB of workspace at 2,048 positions per block,
bringing it to 339 MiB.
Q8_0 weight bytes are unchanged. Batched
projections sum in a different FP32 order, so results are not promised to be
bit-for-bit identical to the serial path. Prompts below 17 tokens use the
serial path. A tail with 16–31 known positions can reuse one 32-position
projection tile. Only live positions update the recurrent state or
attention cache. See the [partial-tile comparison](../.agents/notes/2026-12-18-lwie-prefill-partial-tile.md).
Blocked prefill also reads FFN weights stored by `split-ffn` and
`ffn-down-tile` without changing the resident layouts used by generation.

The [prefill experiment log](../.agents/notes/2026-12-18-batch-lwie-prefill.md)
describes the benchmarks and numerical checks. Compare `first_token_ms`
separately from loading and steady-state generation. On M5 Pro, tiled
prefill [shares K/V reads across adjacent query positions](../.agents/notes/2026-12-18-lwie-pair-prefill-attention.md)
without changing their causal prefix or arithmetic order.

### Optional hybrid prefill on M5 Pro

Build with `prefill-hybrid` (which includes `prefill-blocked`) and select
`LWIE_PREFILL=hybrid` to share a subset of large projection rows between
Metal and Accelerate. The CPU expands its original Q8_0 rows into a reusable
FP32 workspace and runs concurrently with the independent GPU rows. It does
not keep an additional copy of the model. The two paths join before the next
operation uses the result. Below 256 batched positions, Metal handles all
rows. From 256 to 383 positions, Accelerate handles about 10% of the FFN
rows. From 384 positions, it handles about 20% of the FFN and selected
large mixer rows, aligned to tile boundaries. From 960 batched positions,
eight independent Accelerate calls handle about 28% of the eligible rows.
This adds about 15.4 MiB to the reusable FP32 workspace, which is covered by
the working-set guard. See the [wide prefill comparison](../.agents/notes/2026-12-18-lwie-rebalance-wide-prefill.md).
Token selection and generation are unchanged, and `serial` remains the default.

For prompts above 1,024 tokens, hybrid prefill can process up to 1,024
positions per block instead of 512. The larger scratch buffer adds
72 MiB. The engine keeps the smaller blocks if the new allocation would
exceed Metal's limits or fails. Eligible wide hybrid projections also
[interleave their Q8 scratch by eight rows](../.agents/notes/2026-12-18-lwie-interleave-q8-prefill.md)
for contiguous vector loads. This changes neither the resident model
bytes nor the FP32 operands.

The FP16 route stages an FP16 copy of each weight matrix once per block,
so for prompts above 2,048 tokens it processes 2,048 positions per block:
the staging is paid half as often, for 144 MiB more block workspace and
24 MiB more FP16 input staging.
`LWIE_PREFILL_WIDTH=auto|1024|2048|4096` sets the wide block's width;
`auto`, the default, is 2,048 for the FP16 route on such prompts and 1,024
otherwise. A position's arithmetic does not depend on the width. See the
[block width measurements](../.agents/notes/2026-12-19-lwie-prefill-block-width.md).

See the [hybrid prefill measurements](../.agents/notes/2026-12-18-lwie-hybrid-prefill.md),
[projection split tuning](../.agents/notes/2026-12-18-lwie-adapt-hybrid-prefill.md),
and [long-prompt blocks](../.agents/notes/2026-12-18-lwie-widen-hybrid-blocks.md)
for the scope of the timing and numerical checks. The
[reference benchmark runner](../.agents/notes/2026-12-18-lwie-prefill-benchmark-runner.md)
compares LWIE with ordinary llama.cpp and the same reference using FP32
projections, on identical prompt IDs.

## Validated Q8_0 decode settings

For OmniCoder-9B Q8_0 on the Apple M5 Pro, use these three opt-in Cargo features together for the fastest single-stream decode configuration measured so far:

```sh
cargo run --release --manifest-path inference/Cargo.toml \
  --features vocab-prune,ffn-down-tile,split-ffn --bin lwie -- \
  /path/to/omnicoder-9b-q8_0.gguf 100 "En un lugar de la mancha, de cuyo nombre no "
```

| Feature | What it changes |
| --- | --- |
| `vocab-prune` | Uses the high bits to bound vocabulary scores, then reads the low bits only for rows that can still enter the top four. Surviving rows are scored with the original Q8_0 weights and FP32 accumulation order. |
| `ffn-down-tile` | Tiles the FFN down weights and reuses activation loads across four output rows. |
| `split-ffn` | Stores the FFN gate/up signed values and scales in separate planes. |

The combined build measured **32.97 tokens/s** versus **32.85 tokens/s** with just `vocab-prune,ffn-down-tile`, a **0.35%** median gain in post-first-token decode across five paired Quijote runs. Keep the final space in the prompt. For the rate, divide `decode_tokens` by `decode_ms / 1000`; it excludes model loading and time to first token. The five Quijote pairs and two held-out prompt pairs matched all 100 generated token IDs and their decoded bytes. See the [combined benchmark](../.agents/notes/2026-12-17-measure-lwie-gate-up-reuse.md), [vocabulary test](../.agents/notes/2026-12-17-measure-lwie-vocabulary-pruning.md), and [FFN down test](../.agents/notes/2026-12-17-measure-lwie-ffn-down-tiles.md).

The build uses the same GGUF and Q8_0 precision. These features remain opt-in. Leave out `batch-verify` to reproduce the measured combination: when enabled, it uses the packed vocabulary and FFN-down projections for full-logit verification.

### Optional recurrent gate fusion

Add `recurrent-gates-fused` to use one [Metal dispatch](src/recurrent_gate_pair.metal) for the independent alpha and beta projections instead of two. This avoids 24 launches per generated token without repacking weights or changing the Q8_0 arithmetic. It stays off by default.

### Optional shared K/V cache reads

Add `kv-shared` to the Cargo feature list to enable the [shared-cache attention kernel](src/attention_shared.metal). Four query heads reuse each 16-token K/V tile in threadgroup memory. The cache stays FP32 and per-head reduction order is unchanged. Set `LWIE_KV_SHARING` when launching the console:

| Value | Selection |
| --- | --- |
| `auto` | Default in a `kv-shared` build. Share K/V starting at 2,048 visible tokens, including the current position. |
| `auto:1900` | Set a different positive threshold, here 1,900 tokens. |
| `always` | Share K/V at every position; useful for comparisons, not needed at short context. |
| `off` | Always use the original kernel. This is the only mode in a build without `kv-shared`. |

For example, prefix the batch command above with `LWIE_KV_SHARING=auto:1900` and add `kv-shared` to its feature list. Auto counts the live causal prefix, not the allocated context capacity. The interactive CLI caps the context at 2,048 tokens; use the noninteractive CLI for runs beyond that cap, or a lower threshold to exercise sharing earlier in interactive mode.

### Optional FP16 K/V cache storage

Add `kv-fp16` to the Cargo feature list to store attention keys and values as binary16. The model weights stay Q8_0. The key is normalized and rotated before conversion; the attention kernels convert cached values to FP32 for the dot products, online softmax, and accumulation. Each K or V slot falls from 4,096 to 2,048 bytes. This does not change recurrent state storage.

FP32 remains the default. `kv-fp16` works with both readers selected by `LWIE_KV_SHARING`. Since storing K/V in FP16 rounds the cache, do not assume identical output for every prompt. The `batch-verify` feature takes precedence and retains a FP32 cache for its diagnostics. See the [five-pair FP16 comparison](../.agents/notes/2026-12-17-add-lwie-fp16-kv-cache.md).

### Optional chunked attention reader

Add `attention-chunked` to the Cargo feature list to read the attention cache with the [chunked kernels](src/attention_chunked.metal) during generation. The context is split into chunks of 64 positions that always start at the same absolute positions (0, 64, 128, …). One threadgroup reads one chunk of one K/V head once for its four query heads. It computes the scores in the original order, then a softmax and value sum for that chunk. A second dispatch merges the chunks in order with log-sum-exp and applies the output gate. When the context fits in one chunk, the first dispatch writes the result and the merge is skipped. The cache layout is unchanged, and the reader works with both cache precisions (`kv-fp16` on or off). The chunk partials take about 1 KiB per chunk of the context capacity for each of the 16 query heads, shared by all layers: about 0.8 MiB at 3,100 positions.

Scores are bit-identical to the original kernels. The softmax sums the same terms in a different order, so logits can differ in the last bits. Set `LWIE_ATTENTION` when launching the console:

| Value | Selection |
| --- | --- |
| `chunked` | Default in an `attention-chunked` build. Use the chunked reader at every position. `LWIE_KV_SHARING` has no effect, since every chunk already serves the four query heads of its K/V head from one read. |
| `legacy` | Use the single-pass readers, chosen by `LWIE_KV_SHARING` as before. This is the only mode in a build without `attention-chunked`. |

The fixture [attention_chunked_metal.swift](tests/attention_chunked_metal.swift) checks both kernels against a Float64 oracle and the original kernel. Run it from the repository root with `swift inference/tests/attention_chunked_metal.swift inference/src`. The fixture [attention_chunked_timing_metal.swift](tests/attention_chunked_timing_metal.swift) times either reader per layer, with the arguments `inference/src legacy` or `inference/src chunked`. See the [chunked attention measurements](../.agents/notes/2026-12-18-lwie-chunked-attention.md).

The reader runs as split kernels by default: the same floating-point operations in the same order, so every output is bit-identical, with the value half spread over the channels (each SIMD group owns 64 channels of the four query heads of its K/V head, so each V row is read once per threadgroup) and the merge spread over one thread per channel, staging each chunk's weight in threadgroup memory. At 50,000 cached positions with the FP16 cache they take 0.82 ms per layer against 1.37 ms for the serial kernels (a plain read of the same K and V takes 0.68 ms). `LWIE_CHUNKED_READER=serial` selects the serial kernels, `split` or `auto` (the default) the split ones; contexts past 131,072 positions merge with the serial merge. See the [reader at the bus](../.agents/notes/2026-12-19-lwie-chunked-reader-at-the-bus.md).

The same kernels also take up to eight query rows at consecutive positions in one launch, for a speculative pass. `AttentionDispatch::encode_chunked_rows` reads them from the blocked prefill's `qkv` plane and writes its `mixed` plane. Each row sees the cache up to its own position, and its output is bit-identical to a one-row launch at that position. Generation still launches one row. A build with `speculative` sizes the chunk partials for eight rows, about 6.2 MiB at 3,100 positions. See the [multi-row measurements](../.agents/notes/2026-12-18-lwie-chunked-attention-rows.md).

### Optional matrix attention reader

Add `attention-matrix` (it implies `attention-chunked` and `kv-fp16`) to read long FP16 caches during generation with the [matrix kernels](src/attention_matrix.metal), on the GPU's matrix hardware (Metal tensor operations, compiled into a library of their own when the model loads). The table is split into spans of 512 positions at fixed absolute positions; one threadgroup reads one span of one K/V head once for every query row of the launch (four per position, padded to 8, 16 or 32 rows), computes the scores of each 64 keys as one matrix product, updates each row's softmax, and adds the weighted values as a second product. A second dispatch merges the spans in order and applies the output gate. The queries and the softmax weights are rounded to FP16 for the products, which accumulate in FP32: against a Float64 reference the error is up to 1.5e-3 of the head's largest output (the chunked reader's is 2e-6), and the engine still returns the dumps' tokens and the reference engine's at 50,000 tokens. At 50,000 positions one layer takes 0.81 to 1.05 ms for 1 to 8 rows against 1.37 to 5.40 ms with the serial chunked kernels.

By default a launch of two rows or more (a speculative pass) sends each row that sees at least 2,048 positions to the matrix reader, where it is faster at every row count, and the other rows to the chunked reader; a lane that crosses the threshold launches its first rows on one reader and the rest on the other. A launch of one row (a plain step) stays on the chunked reader, whose split kernels are as fast for one row (0.82 against 0.81 ms per layer at 50,000 positions) and keep plain generation bit for bit as it was; for 2, 4 and 8 rows they take 1.07, 1.82 and 3.11 ms against 0.82, 0.86 and 1.05. Set `LWIE_ATTENTION_MATRIX` when launching the console:

| Value | Selection |
| --- | --- |
| `auto` | Default in an `attention-matrix` build: `lanes:2048`. |
| `lanes:N` | Rows that see N positions or more, in launches of two rows or more. |
| `from:N` | Rows that see N positions or more, one-row launches included. |
| `always` | Every row. |
| `off` | No row: the chunked reader everywhere. |

A row's result does not depend on the other rows of its launch, but the kernel for 8, 16 and 32 rows can differ in the last bits, so a speculative pass is no longer bit-identical to plain steps where the matrix reader runs. The fixture [attention_matrix_metal.swift](tests/attention_matrix_metal.swift) checks the kernels against Float64 and the chunked reader, and [attention_matrix_timing_metal.swift](tests/attention_matrix_timing_metal.swift) times both readers per layer; build each with `swiftc -O` and run it with `inference/src`. The ignored test `attention_matrix_dumps_and_step_times` checks the dumps with the reader forced on and times steps and passes. See the [matrix reader measurements](../.agents/notes/2026-12-19-lwie-matrix-attention-reader.md).

### Optional FP16 prefill on M5 Pro

Build with `prefill-fp16` (includes `prefill-hybrid`) and select
`LWIE_PREFILL=fp16`. Eligible prompt projections stage temporary FP16
operands and accumulate in FP32 on Metal TensorOps. This can change the
logits. Stored Q8_0 weights and single-token generation are unchanged.
`LWIE_PREFILL=hybrid` still uses strict FP32 and serial is the default.
This explicit option requires Metal TensorOps and up to 120 MiB of
temporary projection buffers in addition to the hybrid workspace. See the
[measured comparison](../.agents/notes/2026-12-18-lwie-prefill-fp16.md).

With 2,048 live positions and no prediction head feed, the FP16
up projection applies the feed-forward activation to its FP32 accumulators.
It rounds once into the up plane, where the down projection reads the
FP16 inputs. See the [fused up projection checks](../.agents/notes/2026-12-19-lwie-prefill-up-activation.md).

The FP16 route also computes the prompt's attention as block products
([kernel](src/prefill_attention_block.metal)). A threadgroup takes eight
positions of a block and the four query heads of one K/V head, reads each
chunk of 64 cached keys and values once for those 32 query rows, and runs
the scores and the weighted value sum as two TensorOps products with a
row softmax between them. The queries and the softmax weights are rounded
to FP16, the cache is read as stored, and both products accumulate in FP32.
A later key of the same block gets weight 0 exactly, and keys past a
threadgroup's last position are never read. `LWIE_PREFILL_ATTENTION`
selects it: `auto` (the default) uses it for blocks whose last position
sees at least 64 keys, where one launch of each costs the same, `auto:N`
from N keys, `block` always, and `query` never. `hybrid` and `blocked` always keep the per-query
kernels. The fixture
[prefill_attention_block_metal.swift](tests/prefill_attention_block_metal.swift)
checks it against Float64 and against later slots, and
[prefill_attention_block_timing_metal.swift](tests/prefill_attention_block_timing_metal.swift)
times one launch against today's kernel. See the
[block attention measurements](../.agents/notes/2026-12-19-lwie-prefill-block-attention.md).

With an FP16 cache, complete 2,048-position blocks starting at positions 22,528 through 47,104 group neighboring query tiles of the same K/V head. A fully visible key segment skips its per-key causal checks, and partially visible segments keep the mask. The optional `--head-major` mode of the fixture compares both block entries bit for bit at the same shapes and bindings.

### Profiling a prompt and a step

In a `prefill-hybrid` build, `LWIE_PREFILL_PROFILE` reports where the time of a prompt of 257 IDs or more goes, on standard error. `coarse` keeps the prompt's one command buffer and prints the host encoding time, the wait between the commit and the GPU's start, the GPU time and the return (`prefill_profile`), plus the host allocations (`prefill_host`). `stages` also commits a new command buffer, without waiting, wherever the block or the kind of work changes (each projection family by its shape, its FP16 weight and activation staging, the attention, each recurrent kernel, the norms), and prints each one's GPU time by block (`prefill_stage`). The fused FP16 up projection and activation share the `up_activate_12288x4096` stage. The GPU work and its order are unchanged, but each command buffer costs the host about 0.35 ms to start, so a split into more than a few thousand buffers lets the GPU run dry and inflates short stages; compare its sum with a `coarse` run. `LWIE_STEP_PROFILE=coarse|stages|alternate` does the same for each single-position step (`alternate` takes turns). The [attention timing fixture](tests/attention_chunked_timing_metal.swift) also runs at long contexts (`LWIE_FIXTURE_CAPACITY`, `LWIE_FIXTURE_LENGTHS`, `LWIE_FIXTURE_HALF`), where it times the reader's two kernels apart, a plain read of the same K/V bytes, and the reader without its score or value half (`LWIE_FIXTURE_PROBES`). See the [50,000-token attribution](../.agents/notes/2026-12-19-lwie-long-context-attribution.md).

## Speculative step: proposers and the acceptance simulator

The `speculative` feature holds the pure-Rust half of an exact speculative
step: [the acceptance rule](src/agreement.rs), [the proposer
interface and the suffix-lookup proposer](src/propose.rs), and [an offline
acceptance simulator](src/simulate.rs). A pass consumes the anchor (the last
emitted token) and the proposed tokens; it keeps the longest prefix of
proposals that equal the model's own greedy tokens, plus the model's token
after it, so the output stays that of plain greedy generation. An empty
proposal is a plain single step. The console runs it with
`LWIE_SPECULATE=lookup`; see [Speculative generation](#speculative-generation).

Because the pass accepts only greedy tokens, the acceptance of a proposer
that uses no model follows from a dump of the greedy IDs alone. The
`lwie-accept` binary replays a dump pass by pass and prints passes, tokens
emitted, mean tokens per pass, the share of passes with no proposal, and
projected tokens per second for cost tables of the pass by width. By default it
also runs an oracle that knows the future, as the ceiling. The two default cost
tables are predictions from the code study, not measurements; pass measured
ones with `--costs 1:30,2:34,4:35,8:39`.

```sh
cargo run --release --manifest-path inference/Cargo.toml --features speculative \
  --bin lwie-accept -- --n 2,4,8,16 --histogram dump.json
```

A dump is JSON with at least `case`, `prompt_ids` and `output_ids` (the
console's `input_ids` and `output_ids`, first output token included).
`--min-match`, `--alpha` and `--choice recent|frequent` set the suffix
proposer; `--time` times it instead. See the [proposer log
entry](../.agents/notes/2026-12-18-lwie-proposers-and-acceptance.md) for the
first acceptance table.

## Exact multi-position projections

The `speculative` feature also includes `prefill-blocked`, `split-ffn`,
`ffn-down-tile` and `vocab-prune`, refuses `batch-verify`, and adds the
GPU base of the step: [Q8_0 projections](src/spec_q8.metal) that read
each weight once for 2, 4, 8 or 16 positions. Every output column equals, bit
for bit, the single-position kernel's output for that column: the kernels keep
its lane mapping and FMA order. [`spec_q8.rs`](src/spec_q8.rs) holds the shape
of each instance and the host dispatch. The speculative pass uses them.

The [real-model checks](src/spec_q8_check.rs) compare every column of every
projection tensor with the single-position kernels and time all 32 layers'
tensors in place; the command is at the top of that file. On the M5 Pro the
projections of one token (full vocabulary included) took 29.96 ms for one
position and 1.03, 1.50 and 2.96 times that for 4, 8 and 16 positions; see the
[measurement](../.agents/notes/2026-12-18-lwie-multi-position-projections.md).

## Speculative generation

In a `speculative` build, `LWIE_SPECULATE=lookup` makes one-shot generation
speculative; plain generation stays the default. Each round, the
suffix-lookup proposer guesses what follows, and [one pass](src/speculate.rs)
checks the last token and up to seven guesses in one read of the weights
(widths 2, 4 and 8; unused columns are padding). The engine keeps the guesses
the model agrees with plus the model's own next token, and rolls the
recurrent state back past the first rejected guess: it restores a snapshot
taken before the pass and replays the kept positions. The output is the same
token IDs as plain greedy generation.

```sh
LWIE_SPECULATE=lookup cargo run --release --manifest-path inference/Cargo.toml \
  --features vocab-prune,ffn-down-tile,split-ffn,kv-fp16,kv-shared,recurrent-gates-fused,attention-chunked,speculative \
  --bin lwie -- /path/to/omnicoder-9b-q8_0.gguf --text "..." --max-tokens 512
```

Besides what plain generation prints, stderr gets the passes by width
(`1` counts plain steps), the proposals carried and accepted, and the mean
tokens per pass. A pass costs 1.06 to 1.13 plain steps at widths 2 and 4 and
1.55 to 1.76 at width 8, plus about 0.95 ms when it rolls back. The policy
(`carry` and `PASS_COST` in `speculate.rs`) carries guesses only into the
pass with the most tokens expected per unit of cost under a running estimate
of how often guesses are accepted, and takes a plain step when no pass beats
one.

Every step of a speculative session uses the attention arithmetic of the
pass: the chunked reader in a build with `attention-chunked`, the legacy one
otherwise; `LWIE_ATTENTION` is ignored. With `attention-matrix`, rows of a pass
past its threshold take the matrix reader while plain steps keep the chunked
one; there a pass matches plain steps to rounding, not bit for bit. The pass needs about 70 MiB of
scratch and the session `MAX_WIDTH` extra context slots. [The real-model
checks](src/speculate_check.rs) compare a pass and every rollback with plain
steps (tokens, logits, recurrent state, history and K/V, bit for bit) and
measure speculative against plain generation on greedy dumps. Results are in
the [log entry](../.agents/notes/2026-12-18-lwie-speculative-step.md).

## Two sequences in one pass

The `sequences` feature (it implies `speculative`) serves two requests at
once. The [decode workspace](src/decode_workspace.rs) gives each sequence
its own recurrent states, convolution rings and K/V caches of the session's
capacity; the weights, the scratch, the rotary table and the attention
partials are shared. `NativeModel::select` binds every layer to one
sequence, so the plain step, the blocked prefill and the speculative pass
act on it unchanged, and [`step_sequences`](src/sequences.rs) advances both
sequences by one token in one pass: one column per sequence through every
projection, so the weights are read once, and the convolution, delta step,
rotary preparation, K/V write and attention of each layer once per sequence
on its own state. Each sequence's tokens, retained logits and state match
a plain step of that sequence alone bit for bit.

When both requests have 64–384 visible positions, the
[FP16 split reader](../.agents/notes/2026-12-19-lwie-short-paired-attention.md)
can process both single-token queries in one grid and merge their results
in a second grid if needed. Each request uses a separate part of the
existing scratch space. Longer contexts retain the regular reader schedule.

[Grouped embeddings](../.agents/notes/2026-12-19-lwie-grouped-embeddings.md)
gather two to eight IDs in lane order and compute the first normalization
in the same grid. A full hit in the first-projection cache needs only the
raw embeddings. Single-column passes still bind just the selected row.

For a greedy pair the [vocabulary kernel](src/vocab_pair.metal) reads the
high nibbles once for both requests. Each SIMD group reuses the inputs
for [two vocabulary rows](../.agents/notes/2026-12-19-lwie-vocabulary-grid.md).
It scores the best provisional ID
exactly in each request and keeps a row if its upper bound can reach that
request's score in either column. Both columns score every retained row
with the original weights. This keeps ties and the smallest-ID tie break.
Unsafe inputs force a full scan.

[Grouped greedy verification](../.agents/notes/2026-12-19-lwie-four-column-verdicts.md)
also filters rows when it needs verdicts from three to eight columns.
It scores a separate exact seed for each live column. At three or four
columns the verifier evaluates all live columns of a retained row. At
[five to eight columns](../.agents/notes/2026-12-19-lwie-sparse-verdicts.md)
each group checks 32 rows together and computes only the competitive
scores. Padded columns cannot discard a candidate. Sampling and
callers requesting complete logits keep the full projection.

In a two-request plain step, [one grid](src/spec_q8.metal) projects the
recurrent alpha and beta gates for both requests. Each output row keeps
the same FP32 operations in the same order.

Set `LWIE_FIRST_PROJECTION_CACHE=1` to try reusing the recurrent layer's
first projections during plain paired generation after blocked prefill.
The cache holds up to 256 tokens in the existing prefill scratch and stops
using its entries as soon as another blocked prefill reuses the buffer.
Both columns use the original projections on a miss.

```sh
LWIE_PREFILL=fp16 cargo run --release --manifest-path inference/Cargo.toml \
  --features prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune,attention-chunked,speculative,sequences \
  --bin lwie -- /path/to/omnicoder-9b-q8_0.gguf --ids-file a.ids.json --text "..." --max-tokens 512
```

Two prompts, each `--ids`, `--ids-file`, `--text` or `--word`, are processed one after
the other through the same prefill call each would get alone; then both
generate together until each has `N` tokens or the end-of-sequence token,
and a sequence that finishes first leaves the other to plain steps. Output
is greedy and each sequence returns its own plain greedy IDs. Stdout gets
each sequence's input and output IDs and text; stderr gets each sequence's
time to its first token (from the start of the run, so the second waits for
the first prompt), its decode time and rate after the first token, and the
aggregate tokens, time and rate from the first joint step. Every step of the
session reads attention with the pass's arithmetic, as in speculative
generation, and the pass's scratch keeps one rollback snapshot per sequence.
`LWIE_CAPACITY` sets the positions of each sequence; at 51,200 with FP16
K/V the two sequences hold 3,200 MiB of K/V.
The [real-model checks](src/sequences_check.rs) and their measurement are in
the [log entry](../.agents/notes/2026-12-19-lwie-two-sequences.md).

### Speculation for two sequences

With `LWIE_SPECULATE=lookup`, or `mtp` in a build with `mtp` (and
`LWIE_MTP_GGUF`, `LWIE_MTP_VOCAB` and `LWIE_MTP_PREFILL` as for one prompt),
the two-prompt mode speculates for both sequences
(`sequences::generate_speculative`). Each sequence has its own suffix lookup,
its own acceptance estimates and, with `mtp`, its own head cache, pending
row, drafted IDs and backlog ring (the head's weights are shared; each
sequence's head cache and ring add 216 MiB at a capacity of 51,200 with FP16
K/V). Each sequence chooses between its lookup and its head as the
one-prompt loop does. Each pass carries one lane per live sequence: its last
token, then as many of its proposals as `speculate::plan_lanes` gives it.
The planner uses the available lengths before drafting, so the head computes
[only the prefix offered to the verifier](../.agents/notes/2026-12-19-lwie-plan-before-drafting.md).
The planning rule maximizes the expected tokens per unit of predicted cost, where a
pass costs `PASS_COST` of its total columns plus, per lane, attention that
grows with that sequence's context and with its rows. For one sequence at
short context it is the one-prompt rule. Acceptance and rollback are per
sequence. By default, a lane rejected in part restores its own snapshot and
replays its kept positions from the archive. The other sequence keeps the
state the pass left it in.

Set `LWIE_SPEC_RECURRENCE=deferred` to try
[deferred recurrent updates](../.agents/notes/2026-12-19-lwie-deferred-recurrence.md)
in the grouped speculative loop. This records the update factors in snapshot
space. Each lane applies only its accepted updates in order when the next
pass loads its state. Leaving the loop or switching to plain generation
flushes pending updates. This can save work on partially accepted passes.
Count the final flush in the cost of returning the model for reuse, even
when measuring token emission separately.

The head catches each sequence up on its kept positions
and drafts for it in one command buffer after the pass. With FP16 K/V,
two active draft chains [share their matrix projections](../.agents/notes/2026-12-19-lwie-paired-head-projections.md)
while both have tokens to propose. Each keeps its own attention, vocabulary
and cache. A longer chain finishes its remaining drafts alone. With
`context:N`, only the current request's [live vocabulary rows](../.agents/notes/2026-12-19-lwie-live-draft-vocabulary.md)
can win, even when reusing the head after a larger vocabulary. Stderr also gets,
per sequence, the passes, proposals and acceptances by source and the rows
its lanes had. The [checks](src/sequences_speculate_check.rs) compare each
sequence with its plain steps alone; the measurements are in the
[log entry](../.agents/notes/2026-12-19-lwie-speculation-two-sequences.md).

## MTP head: the model's own draft proposer

Qwen3.5-9B ships one extra decoder layer, the multi-token-prediction (MTP)
head, which predicts the token after next from the trunk's final normalized
hidden state and the embedding of the next token. The OmniCoder GGUF does not
carry it; a second GGUF does (the base Qwen3.5-9B Q8_0, or OmniCoder with the
head grafted on). The `mtp` feature, which implies `speculative`, reads only
the 15 `blk.32.*` head tensors from that file with the same bounded directory
reader, and refuses a file whose head tensors are missing or have the wrong
shape or type, naming the tensor. The head uses the trunk's resident
embedding and output matrix. It adds 258.6 MB of weights and its own K/V
cache, which takes 4 KiB per position with `kv-fp16` and 8 KiB without it.

[The pure half](src/mtp.rs) binds the tensors, plans the head's buffers, sizes
the draft vocabulary variants and computes the acceptance statistic. [The GPU
half](src/mtp_session.rs) encodes the head with the trunk's own kernels: RMS
norm, the Q8_0 projections, the attention layer, the FFN and the vocabulary
selection. It adds [three small kernels](src/mtp.metal): an embedding that
reads its token ID from a GPU buffer, a row copy, and the head's input stage
for a block of prompt positions. The head computes in the
trunk's decode scratch between trunk steps. It never writes the trunk's
state, cache or selected token, so plain generation is unchanged. A
speculative loop calls `MtpHead::encode_draft`, `encode_catch_up` and
`encode_keep`. Their documentation states what the caller leaves on the GPU
and what each call leaves behind.

Shadow drafting checks the wiring. The console generates plainly, one token
per step, and after every step drafts the next k tokens with the head without
using them. It then replays the speculative loop over those drafts. For each
vocabulary variant and draft length from 1 to k, it prints the mean tokens per
pass and the share of passes that accepted each chain position. It prints
them over the first 301 output tokens and over the whole output. The prompt
is consumed serially.

```sh
LWIE_MTP_GGUF=/path/to/Qwen3.5-9B-Q8_0.gguf LWIE_MTP_DRAFT=4 LWIE_MTP_VOCAB=exact,rows:131072 \
cargo run --release --manifest-path inference/Cargo.toml \
  --features vocab-prune,ffn-down-tile,split-ffn,kv-fp16,mtp --bin lwie -- \
  /path/to/omnicoder-9b-q8_0.gguf --ids 1642,632,32779,401,1147,855,6245,11,401,185523,12371,874,220 --max-tokens 300
```

| Variable | Meaning |
| --- | --- |
| `LWIE_MTP_GGUF` | The GGUF that holds the head. Setting it turns shadow drafting on. |
| `LWIE_MTP_DRAFT` | Tokens drafted per step, 1 to 8. The default is 4. |
| `LWIE_MTP_VOCAB` | Up to four comma-separated ways to choose a drafted token. `exact` searches the whole vocabulary, as the trunk does. `rows:N` takes the exact arg-max of the first N rows; byte-BPE IDs follow merge order, so low IDs are the frequent pieces. `high` and `high:N` use the high-nibble scores of the `vocab-prune` layout, over all rows or the first N. `context:N` (N at most 16,384) scores a vocabulary per request: the first N rows plus every distinct token of the sequence's prompt and output, at most 32,768 rows whose high planes are gathered into the sequence's own range of the head (76 MiB per sequence), extended as tokens are generated; after each window of 64 judged drafts, a sequence drafts the next window over the full high planes if more than 10% of this window's drafts were rejected at a token outside its vocabulary. Speculation (`LWIE_SPECULATE=mtp`, one prompt or two) defaults to `context:16384`; shadow drafting defaults to `exact`. |
| `LWIE_MTP_START` | With `prompt`, the default, the head's cache covers every position. With `generated`, it starts empty at the first generated token. |

The ignored test `native_model::mtp::measurement::measure_draft_cost` times
the head's pieces on the GPU, by command-buffer time. It reads the model paths
from `LWIE_TEST_GGUF` and `LWIE_MTP_GGUF`. See the [MTP proposer log
entry](../.agents/notes/2026-12-18-lwie-mtp-proposer.md) for the measured
acceptance and cost.

### The head in the speculative loop

`LWIE_SPECULATE=mtp`, in a build with `mtp` and with `LWIE_MTP_GGUF` set,
runs speculative generation with two proposers: the suffix lookup and the
head. `LWIE_SPECULATE=lookup` keeps meaning the lookup alone. Every token
still comes from a verified pass, so the output is that of plain greedy steps.

A cycle has one or two command buffers:

1. The pass, over the anchor and the carried proposals, followed by copies of
   its final normalized rows into the head's backlog ring. Its tokens are read
   back and judged.
2. Only when something depends on the verdict: the rollback of the rejected
   positions, and, when the head drafts next, the head's catch-up of every
   position kept since it last drafted, then its draft of the next proposals
   from the kept anchor.

The catch-up is lazy: while the lookup does the proposing, the head's cache
is not kept current, and a fully accepted pass needs no second buffer. The
ring holds 1,024 rows (16 MiB); when the positions waiting for the head would
overflow it, the head catches up on all of them at the start of the next
pass's buffer. Either way the head's cache ends up as an eager catch-up
leaves it, so its drafts are the same. `LWIE_MTP_CATCH_UP=eager` restores
the catch-up in every cycle's second buffer; `lazy` is the default.

The policy that weighs a pass's cost against its expected tokens chooses the
proposer and the draft length. It keeps one acceptance estimate per proposer.
A drafted token costs about 0.04 plain steps with the default vocabulary step,
`context:16384` (0.08 with `high:131072`). The lookup's proposal is used when its expected rate is at
least the head's net of that cost, and then the head does not draft.
`LWIE_MTP_VOCAB` selects another vocabulary step.

The head catches up on every prompt position, whatever `LWIE_PREFILL` says.
With a serial prompt it does so one position at a time. Under
`LWIE_PREFILL=blocked`, `hybrid` or `fp16`, each block of the prefill
completes its last layer up to the output norm, which a prefill without a head
skips. The block then catches the head's cache up on all its positions in one
batch: the input stage, `eh_proj`, the head's K and V projections and the key
normalization and rotation, with the prefill's own projection kernels. The
serial steps at the end of the prompt catch it up one by one. The trunk's
state, cache and first token are bit-identical to a prefill without the head.
The head's cache equals the serial prompt's up to the prefill's own
arithmetic. `LWIE_MTP_PREFILL=empty` restores the earlier behavior, in which
the blocked prefill computes nothing for the head and its cache starts empty
at the first generated token, and `feed` keeps feeding at any length. The
default, `auto`, feeds a prompt of at most 8,192 IDs and starts the head
empty above (for a pair, per prompt): feeding cost 125 ms at 3,000 IDs and
returned 2.4% to 3.5% at 512 tokens, but at 50,000 IDs it cost 3.3 s per
prompt for 2 to 6 points of acceptance, which 1,024 tokens did not repay.
`native_model::mtp::prefill_feed_check::blocked_prefill_feeds_the_head_without_changing_the_trunk`
checks both, for every prefill mode and for prompt lengths that exercise
every block shape. See the [prefill log
entry](../.agents/notes/2026-12-18-lwie-prefill-feeds-the-head.md).

The ignored test `native_model::mtp::loop_measurement::mtp_measure_against_plain_and_lookup`
compares plain steps, the lookup loop and the two-proposer loop in one
session per dump. It reads `LWIE_TEST_GGUF`, `LWIE_MTP_GGUF` and
`LWIE_TEST_DUMPS`, plus the [deep prose fixture](tests/fixtures/quijote_deep_3000.txt),
a passage from the middle of the Second Part of Don Quixote (Project Gutenberg
ebook 2000). See the [loop log entry](../.agents/notes/2026-12-18-lwie-mtp-speculative-loop.md).

The ignored test `native_model::mtp::switch_measurement::mtp_measure_switch`
times one switch, old against new with an A/A pair, in one session per case
(`LWIE_MTP_SWITCH=catch-up`, or `lookup` for the lazy loop against the lookup
alone). `native_model::mtp::lazy_check::lazy_catch_up_leaves_the_eager_cache`
checks that the lazy catch-up, with the ring's bound forced, leaves the head's
cache and drafts as the eager one does. See the [lazy catch-up log
entry](../.agents/notes/2026-12-18-lwie-lazy-catch-up-and-tail-draft.md), which
also says why drafting at the tail of the pass was left out.

The [roadmap](ROADMAP.md) holds the plan of the contest side that works on this branch: the target, what is being built, what comes next and what was ruled out. Read it to resume the work after an interruption.

## Sampling and the chat format

The `sampling` feature (it implies `vocab-prune`) lets the engine sample with
the parameters the model's authors recommend and put a request to the model
in its chat format. Greedy selection stays the default.

[The sampler](src/sample.rs) is llama.cpp's chain (b13368, default order):
penalties, top-k, top-p, min-p, temperature, then the draw. Temperature comes
last, so top-p and min-p judge the untempered scores. `Params::recommended`
holds OmniCoder-9B's model-card values: temperature 0.6, top-p 0.95, top-k 20,
min-p 0, presence penalty 0. Top-k must be at least 1. The penalties may only
lower a score, and their window holds at most 64 IDs, prompt included.

The GPU never hands back all 248,320 scores. [The selection](src/select_top.metal)
returns exact top scores and the host runs the chain on them, which takes
microseconds. The decode step's pruned vocabulary projection first seeds itself
with four candidates, as greedy selection does, and lists every exact score at
or above the smallest seed. When that settles the top-p cut whatever the
unlisted scores are (`sample::partial_survivors`), the token is drawn from the
list. Otherwise a second command buffer selects again from the same high-plane
scores with every candidate the chain needs: `top_k`, plus one for each ID in
the penalty window when a penalty is on, at most 128. That second selection
costs about 1.3 ms at top-k 20. A speculative pass selects from each position's
full scores, about 33 us more per position than the arg-max. A list holds up to
1,024 entries; on overflow the host reads the full scores.

The draw at absolute position `p` uses a uniform number derived from the seed
and `p` alone, so the token sampled at a position depends only on its scores,
the IDs before it and the seed. A speculative pass accepts a proposal that
equals the token sampled at its position. For a given seed, `lookup` and `mtp`
speculation therefore return the same IDs as plain sampled steps.

[The chat format](src/chat.rs) writes out the chat template stored in the GGUF
for one optional system message, one user message, tool declarations and the
thinking setting (on by default: the prompt ends `<think>\n`). It tokenizes
the result as llama.cpp's server does: each part of the prompt alone, the
template's own text with special tokens parsed and the request's text without,
so a message that spells `<|im_end|>` keeps it as text. User-defined tokens
such as `<think>` are split out in both, as in the reference engine. [The
fixtures](tests/fixtures/chat) hold the reference engine's rendered text and
token IDs for each case.

```sh
LWIE_SAMPLING=recommended,seed=42 LWIE_SPECULATE=mtp LWIE_MTP_GGUF=/path/to/Qwen3.5-9B-Q8_0.gguf \
cargo run --release --manifest-path inference/Cargo.toml \
  --features vocab-prune,ffn-down-tile,split-ffn,kv-fp16,kv-shared,recurrent-gates-fused,attention-chunked,speculative,mtp,sampling \
  --bin lwie -- /path/to/omnicoder-9b-q8_0.gguf --chat inference/tests/fixtures/chat/game.json --max-tokens 512
```

| Setting | Meaning |
| --- | --- |
| `--chat REQUEST.json` | An OpenAI-style request: `messages` (an optional system message, then one user message), optional `tools`, and `chat_template_kwargs.enable_thinking` (default true). Raw prompts and `--ids` work as before. |
| `LWIE_SAMPLING` | Unset: greedy. `recommended`, `greedy`, or `key=value` pairs over the recommended values: `temp`, `top_k`, `top_p`, `min_p`, `presence`, `frequency`, `repeat`, `last_n`, `seed` (for example `recommended,seed=7`). |

With `sequences`, the pair form of the console takes `LWIE_SAMPLING` too:
sequence `s` draws with seed `S + s` and keeps its own history, so each returns
the IDs it returns alone with that seed (`LWIE_SAMPLING=recommended,seed=20261219`
gives the first request 20261219 and the second 20261220). The joint step draws
each column's token from that column's exact top candidates, in the plain joint
loop and with `LWIE_SPECULATE=lookup|mtp`.

Shadow drafting (`LWIE_MTP_DRAFT`) is refused while sampling, because it
reads a greedy anchor on the GPU. The ignored tests in
[`sampling_check.rs`](src/sampling_check.rs) check the GPU's candidates against
full scores and the greedy settings against the dumps. They also compare the
chat format with the reference engine, time the selection by candidate count,
and measure sampled speculative generation against plain sampled steps.
