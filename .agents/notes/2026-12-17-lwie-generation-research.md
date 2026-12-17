# LWIE generation research: routes, results, and decisions

**Scope:** single-stream greedy generation after the first token, Tesslate OmniCoder-9B Q8_0, Apple M5 Pro, Metal. We did not change model weights, lower the deployed precision, or count prompt processing as generation. This is a record of experiments, not a list of changes to enable blindly. The [inference README](../../inference/README.md#validated-q8_0-decode-settings) is the configuration guide.

## Round closeout: what is settled

| Decision | Evidence | Status |
| --- | --- | --- |
| Set a repeatability threshold before calling a small gain | Seven A/A pairs per context, same resident model and state. Median absolute noise was 0.123% short and 0.0415% at 3,000 tokens. Twice the median gives screening thresholds of **0.245%** and **0.083%**. Individual pairs can vary more. | [Measured; keep for same-session A/B](2026-12-17-measure-lwie-decode-noise.md). Do not apply these thresholds directly to cold starts or different engines. |
| Re-profile the validated single-position path | Normal GPU command medians were 29.97 ms short and 36.38 ms at 3,000. The sampled attention kernel grew from 0.238 to 6.628 ms per step, explaining nearly all of the increase. Logical payload rates vary by stage and do not establish DRAM bandwidth. | [Measured](2026-12-17-profile-lwie-validated-decode.md). No blanket memory-ceiling claim. |
| Fuse recurrent alpha and beta | 24 fewer dispatches per token. Median **paired** gain: **+0.501%** short (32.86 → 33.05 tok/s arm medians) and **+0.423%** at 3,000 (27.24 → 27.35). Seven wins in each context, identical IDs. | [Keep opt-in](2026-12-17-fuse-lwie-recurrent-gate-projections.md). |
| Repack recurrent output for four-row reuse | The projection alone improved 1.530 → 1.491 ms, but full generation measured **−0.005%** short and **+0.022%** at 3,000, below noise thresholds. | [Discarded; retain the packed route](2026-12-17-test-lwie-recurrent-output-layout.md). |
| Continue optimizing the verifier | At widths 2/4/8 with checkpoints: 37.15/67.58/146.52 ms, or 1.20×/2.18×/4.72× the matching 31.03 ms serial control. At width four, shared projections accounted for 63.79 of 69.96 instrumented ms. The remainder was below the 10% gate at all widths, even when it included unassigned time. | [Gate closed](2026-12-17-attribute-lwie-batch-verifier.md). Do not resume batch optimization or proposer work in this round. |
| Strengthen the comparison with llama.cpp | **+9.2% decode** was observed at 3,000 tokens in two runs per engine, same input IDs and output bytes, with llama.cpp using FP32 K/V. This is not the larger comparison requested by the plan. | **Open validation:** five alternating pairs per engine, then repeat against the comparator's default K/V separately. No new kernel required. |

The subsequent [3,000-token Python benchmark](2026-12-17-compare-lwie-python-decode.md) used all five validated features. In five alternating pairs, LWIE measured 27.39 tok/s against 24.99 for llama.cpp with FP32 K/V (+9.66% paired), but trailed llama.cpp's default FP16 K/V at 31.76 tok/s (−13.77% paired). The output bytes matched for this fixture. This is separate from the original prose benchmark.

## Results to keep in view

| Benchmark | Result | What it establishes |
| --- | ---: | --- |
| Early packed projection A/B, short Quijote | 10.62 → 30.90 tok/s | Processing eight Q8 blocks per iteration was the largest measured early improvement. |
| Vocabulary filter A/B, short Quijote | 32.02 → 32.66 tok/s (+2.0%) | Five timing pairs; both extra prompts also won; matching IDs and bytes. |
| Add FFN down reuse to the vocabulary filter | 32.66 → 32.85 tok/s (+0.6%) | Five Quijote timing pairs plus two extra prompts; same IDs and bytes. |
| Add the existing FFN gate/up split to those two | 32.85 → 32.97 tok/s (+0.35%) | Seven timing pairs; same IDs and bytes; no new gate/up kernel needed. |
| Eligible long-context K/V sharing at 2,048 | 27.27 → 28.12 tok/s (+3.1%) | Five alternating replays per mode from the same resident state. The three prior options were active in both modes. |
| Actual 3,000-token input, LWIE versus llama.cpp | **26.39 versus 24.18 tok/s (+9.2% for LWIE)** | Two sequential runs per engine, same 3,000 input IDs, 100 generated tokens, and matching text bytes after excluding the comparator's two terminal line feeds. |

Rates from different rows are **not a benchmark ladder**: each percentage refers to its own matched control. At 3,000 tokens, llama.cpp ran its prompt pass in 3.13 s; LWIE took 95.49 s to the first token, excluding model load. Those measures are reported separately and do not establish an overall latency win. The current research scope remains generation.

## 1. Establish the bottleneck

- **Resident model and device-side token picking.** Weight bindings were resolved once, scratch was reused, the recurrent state stayed in place, and the GPU reduced scores to one ID. Decode read back four bytes rather than a logits vector. The architecture already fused [residual addition with RMS normalization](2026-12-17-fuse-lwie-residual-rms.md), [gate/up with SiLU](2026-12-17-fuse-lwie-ffn-gate-up.md), and [recurrent output normalization and gating](2026-12-17-fuse-lwie-recurrent-output-gating.md). See the [resident session](2026-12-17-wire-lwie-resident-session.md) and [greedy selector](2026-12-17-select-lwie-greedy-output.md).
- **Metal timestamps, not a DRAM trace.** The short-prompt profile recorded about 32.17 ms on the GPU and 0.08 ms assembling commands on the CPU. The heavily instrumented runs attributed about 12.25 ms to gate/up, 6.28 ms to FFN down, 9.26 ms to other Q8 projections, and 3.87 ms to the vocabulary matrix. Instrumentation perturbed absolute times. The packed route accesses about 8.43 GB of *logical* weights per decode step. That is not a hardware measurement of DRAM reads, and nominal buffer barriers were not CPU waits.
- **Reading versus arithmetic.** On the vocabulary matrix, a read/checksum proxy took about 3.65 ms versus 3.82 ms for the full dot product. Subtracting these measurements does **not** isolate an exact ALU cost; the kernels differ and reading and computing overlap. On gate/up synthetic inputs, keeping the arithmetic unchanged while reducing distinct resident weights from about 107 MB to 1.11 MB cut 0.372 ms to 0.167 ms. Both probes put weight traffic and reuse ahead of host micro-optimizations.
- **Memory crests.** Wired memory rose by about 9 GiB during GPU work in both packed and split runs and fell back while the process remained loaded; no new swap pages were observed. This was consistent with temporary pinning, not proof of its precise attribution or of a leak.

## 2. Q8 projections and byte layout

| Route | Evidence | Decision |
| --- | --- | --- |
| Eight-block packed SIMD loop | The [packed projection A/B](2026-12-17-speed-lwie-q8-projections.md) kept the generated IDs and produced the 10.62 → 30.90 tok/s result. | Kept in the baseline. |
| Separate Q8 values and scales for gate/up | Synthetic scalar/vector layouts looked better; the vector gain did not generalize uniformly to real weights. The first [split trial](2026-12-17-measure-lwie-split-ffn.md) was 30.60 → 30.79 tok/s and did not clearly exceed the earlier 30.90 observation. The [combined rerun](2026-12-17-measure-lwie-gate-up-reuse.md) measured +0.35% with both other options active. | Keep `split-ffn` opt-in. |
| FFN down: split planes, four-row tiling, and activation reuse for two or four rows | Tiling plus reuse across four outputs was the winner: 1.317 → 1.280 ms isolated across seven real layers, 30/30 wins, bitwise matching arithmetic; +0.6% in the [full run](2026-12-17-measure-lwie-ffn-down-tiles.md). Split planes alone and two-row reuse were not comparable wins. | Keep `ffn-down-tile` opt-in. |
| Gate/up: tiled separate streams versus interleaved streams, one/two/four rows | Over seven real layer pairs the existing split path took 2.521 ms, new two-row versions 2.526–2.527 ms, new four-row versions 2.593–2.639 ms, with bitwise matching outputs. | Do not add a new layout. |
| Skip exactly zero weight blocks | Among 22,020,096 sampled gate/up Q8 blocks, none had a zero scale or all-zero codes. | No exact block-sparsity optimization justified by this sample. |

## 3. Vocabulary: skip reading weights, not just calculating rows

1. **Partial-row bounds using natural and activation-energy ordering.** A late threshold rejected most rows only after most of their weights were read. Reading 87.5% of each row gave 98.9% median rejection on the energy-ordered diagnostic. A held-out two-pass run that read 93.75% of each row cut 3.72 → 3.59 ms, but started with the true fourth score already supplied. A shorter prefix could make latency worse. Not integrated: the row rejection statistic overstated the work actually saved.
2. **Hierarchical bounds with compact metadata.** Tried a rank-32 bound, 16-row leaves, and original, residual-norm, and spatial partitions. Training examples looked strong; the eight held-out positions had a median of **zero** whole blocks skipped, even with an oracle threshold. Not integrated.
3. **Exact bit-plane filtering.** Three leading bits produced bounds too loose to use; five bits discarded more rows but ran slower. Four leading bits plus compact norms supplied a useful bound. The GPU calculated four exact seed scores itself, skipped only rows strictly below their threshold, and reconstructed unchanged Q8_0 weights for survivors. The [single-copy test](2026-12-17-measure-lwie-vocabulary-pruning.md) measured 3.63 → 2.84 ms in the head alone. On held-out prompts a median of roughly 67% of 16-row blocks contained no survivor for the *exact second pass*; the first pass still read the high plane for every row. The real motor delivered +2.0% on short Quijote. Keep `vocab-prune` opt-in. It is not a dense-logits API.

## 4. Share weight reads across candidate positions

- **Multi-position Q8 projections:** synthetic separate-versus-shared dispatches showed the opportunity: gate/up at four positions, 1.517 → 0.384 ms; FFN down, 0.793 → 0.268 ms; vocabulary, 15.102 → 4.831 ms. These are isolated projection comparisons, not single-stream token rates.
- **Exact verifier:** the [real-model test](2026-12-17-verify-lwie-batch-positions.md) checked logits, recurrent state and cache for known positions. The [rollback test](2026-12-17-verify-lwie-rejected-batch.md) kept the accepted prefix and reproduced the next token after a rejected suffix.
- **Accepted throughput:** the [ideal-candidate diagnostic](2026-12-17-measure-lwie-accepted-tokens.md) measured 55.96 tok/s at four positions and 51.87 at eight. These are *oracle* numbers. A real prompt/history suffix lookup proposed no usable extra positions on Quijote and measured about 31.23 tok/s. The verifier alone is not an acceleration. The trained multi-token proposal/MTP or compatible draft-model direction was discussed and parked, not implemented or measured.

## 5. Long-context attention

| Route | Evidence | Decision |
| --- | --- | --- |
| One KV tile shared by four query heads | At 1,900 tokens over four layers, 2.549 → 2.021 ms isolated, identical FP32 outputs. Tile sizes 1, 4, 8 and 16 were tested; 1 lost, 8/16 were strongest. Same-state decode at 2,048 improved 27.27 → 28.12 tok/s. | [Keep `kv-shared`](2026-12-17-share-lwie-attention-cache.md). `auto` starts at 2,048 live tokens; `auto:N`, `always`, and `off` are available. |
| Parallel score stage, followed by wider value accumulation | At 3,000, about 3.21 ms for four layers versus 3.20 ms with the existing shared kernel. FP32 equality held; the wider route was faster at shorter prefixes in isolation but did not establish a meaningful engine improvement there. | No integration. |
| Separate softmax coefficients from value accumulation; share V across four heads | Parallel coefficients and the additional V-reuse versions all matched bitwise, but lost to the tiled control at 3,000 (about 3.37–4.42 ms across four layers). The extra passes, coefficient traffic or synchronization offset the intended reuse. | No integration. |
| K/V stored by head or physically interleaved | About 3.22 → 3.17 ms for head-major (roughly 1.6% **in attention**); interleaving was near the existing control. Probe retained FP32 equality. No full-motor A/B. | Do not redesign the cache based on that isolated signal. |

## 6. Boundaries, evidence, and remaining questions

- **Closed for this round:** lowering precision, weight compression, draft networks/MTP, multi-stream serving, and prompt batching. These were discussed or explicitly set aside; they are not unreported measured gains. Prompt processing stays outside this investigation.
- **Highest-value next measurement:** finish the 3,000-token comparator repeat. Alternate engine order, record the pairing, retain the exact 3,000 IDs and 100-output check, and report FP32 K/V and comparator-default K/V separately. Keep decode and first-token latency separate. The published +9.2% row predates the alpha/beta option; rerun the documented configuration rather than adding that gain to the old cross-engine figure.
- **No new kernel promoted:** the profiled single-position follow-ups are closed with one opt-in win (alpha/beta) and one no-gain result (recurrent output). Reopen a kernel only when new evidence points to a specific opportunity above its measured noise.
- **Separate maintainer decision:** FP16 K/V for LWIE is not authorized by this round. If considered later, label it a precision-changing experiment, with separate quality and parity criteria. Do not mix it into the FP32 K/V comparison.
- **Acceptance rule:** distinguish an isolated kernel win, a logical-byte reduction, and a real tokens/s gain. Check output IDs and decoded bytes end-to-end, valid prefixes and FP32 parity where applicable, plus multiple alternating runs at matched context. A smaller output count or a faster prompt pass does not count as faster generation.
- **Reproduction artifacts on the development checkout:** short profiler and working-set experiment in `.tmp/lwie-runs/`; vocabulary probes in `.tmp/lwie-vocab-prune/`; FFN down in `.tmp/lwie-ffn-down.oROvqc/` (use `reuse-verified-offsets.log`); gate/up in `.tmp/lwie-gate-up.IdtMTW/` (use `corrected.log`); causal tests and 3,000-token benchmark in `.tmp/lwie-kv-share.naQUrG/` and its `llama-3000/` subfolder; parallel attention and alternative cache layouts in `.tmp/lwie-kv-parallel.akooS1/`. Scratch logs are local, not published dependencies. The 3,000-token benchmark used llama.cpp b13368, GPU offload and FP32 K/V; raw prompt SHA-256: `74e4fadb2f8e3d468927b8a778e634830e02e31e222adbcf72d1688a576cfe12`.
