# LWIE hypothesis register

Private Codex research record opened on 2026-12-19. **Astra alone maintains this register and the [opening brief](AGENTS.md).** Sol supplies evidence and never edits either file. See [current state and next decision](AGENTS.md#current-state-and-next-decision) and the [round 0 evidence](#round-0-evidence). Check Diego's latest signal before acting.

## Recording a decision

Keep one permanent ID per testable idea or variant. Append dated evidence under that ID in English, linking related IDs. Record who designed each implementation separately from the origin of the research question for [author credit](../AGENTS.md#commit-attribution). Preserve failed attempts before removing their code. Separate observations, predictions and candidates. A result closes only the tested configuration at the sensitivity demonstrated.

- **Before a test** record origin, mechanism, workload, control, expected change and unit, tolerable noise, correctness criteria and the cheapest test that can distinguish the explanations.
- **Stage** can be untested, paper analysis, quick prototype or full machine test. **Decision** can be open, measured negative, inconclusive, incorporated, deferred or excluded. A candidate below is open and untested unless explicitly deferred. A prior measurement in its row is context for the proposed test. Unresolved effects remain unmeasured.
- **Evidence** must include machine-generated results, paths to raw artifacts, exact build and command, active variant, matched controls, repetitions, noise, correctness, latency, throughput, loaded and peak memory, regressions and limitations. Record the conclusion, what failed and why, surviving variants, condition for reopening and next discriminating test. Keep component effects distinct from measured engine gains.
- **Internal record.** Keep every outcome here, including missing measurements, failures, unreliable results, first differing IDs and reference ties. Apply the [two-table filter](AGENTS.md#reporting-progress-and-closing-results) separately. Both reports require complete reliable pairs with identical outputs on both requests, workloads, test sets and repetition counts. Even a contest tie cannot excuse different IDs. Omit ineligible comparisons entirely. A valid regression never advances retained progress.

## Inherited baseline

The opening observations come from Claude's work already present in this checkout. See the [evidence index](../.agents/notes/2026-12-18-lwie-claude-first-turn-index.md), [final measurements and settings](ROADMAP.md#lwie-under-the-new-conditions-at-the-end-of-the-turn-measured), [suite](tests/suite50k/README.md), [fixed stock results](tests/suite50k/reference/reference.json) and [plain greedy IDs](tests/suite50k/reference/greedy-ids.json). These summaries cannot substitute for a new paired comparison.

The historical setup used this M5 Pro, OmniCoder-9B Q8_0, stock llama.cpp b13368 and two concurrent 50,000 + 1,024 requests. LWIE used capacity 51,200 per sequence, FP16 prefill and KV, and the per-request draft vocabulary for MTP. The [inherited table](ROADMAP.md#lwie-under-the-new-conditions-at-the-end-of-the-turn-measured) separates new code, prose and the GPL license. Keep it outside both progress reports until matched evidence qualifies.

Five greedy requests matched the plain reference strictly. At prose B index 570 the reference's own plain and speculative runs diverged by a choice with a 0.0007 logit gap. LWIE followed the speculative continuation under [rule 20](share/game-manual.md#what-may-change-and-what-may-not). That excludes the pair against plain stock from both reports. Sampled runs use different random streams. The sampled MTP license case was unmeasured. Clocks differed across harnesses, repetitions were limited and the machine sometimes slowed down. Small leads need fresh controls. This record uses the committed summaries only.

### Comparisons to resolve

From the [roadmap priorities](ROADMAP.md#next-turn-in-order) and Diego's opening talk. These are possible checks during play.

| ID and origin | Candidate and expected impact | Evidence boundary and cheapest next check |
| --- | --- | --- |
| M01 · Roadmap | Reconcile clocks to see which relative leads survive in tokens/s. | Console and server boundaries differ. Align one pair's timestamps first, then rotate at least three repeats per cell where needed. Keep the fixed reference intact. |
| M02 · Roadmap | Starting memory pressure may explain slow prefill and noisy generation. | Free memory correlated with first-token time. Pair identical runs across starting memory states, logging reclamation, load, power and noise. |
| M03 · Diego | Compare plain, lookup and MTP to find where drafting repays verification. | Match each mode to stock where available. Start with accepted tokens per pass, cost per accepted token and total tokens/s by text. Record missing controls here only. |
| M04 · Roadmap | A different stock draft length at 50k may narrow the lead. | Length three came from shorter contexts. Sweep length on one matched 50k case as a separate sensitivity study. |

## Attention and lossless KV

[T7, T12 and T14](ROADMAP.md#pieces-of-the-second-stretch) distinguish the original chunked reader from the [split reader](../.agents/notes/2026-12-19-lwie-chunked-reader-at-the-bus.md) and [matrix reader](../.agents/notes/2026-12-19-lwie-matrix-attention-reader.md). Keep the existing precision. Require bit-exact reconstruction of stored data and test output parity separately.

| ID and origin | Evidence or candidate | Decision, boundary and next test |
| --- | --- | --- |
| K01 · T12 | **Measured negative, exact prototype.** At 50k, lossless FP16 K and V packed 1.12×. Chunked reading rose from 1,363 to 2,048 µs/layer. Estimated saving for two sequences was 340 MiB. Entropy was 13.64 and 13.66 bits respectively. | [T12 findings](ROADMAP.md#not-pursued) reject that decoder for speed on that reader. Much of its cost was independent of bytes. Reopen for memory relief or a more bandwidth-bound reader. Measure bytes saved and decode cost separately. |
| K02 · Diego | **Candidate.** Give K and V different lossless layouts to suit scoring and accumulation. | Similar entropy weakens a size-only argument. Compare asymmetric and uniform packing at equal precision using K03 and K04 costs. |
| K03 · Opening discussion follow-up | **Candidate.** Pack K alone to reduce score traffic. | Leave V untouched. Compare score µs/layer, reconstructed K bits and net bytes with unpacked K. |
| K04 · Opening discussion follow-up | **Candidate.** Pack V alone to reduce value traffic. | Leave K untouched. Measure reconstruction plus accumulation against raw V with the same weights. |
| K05 · Opening discussion follow-up | **Candidate.** Reconstruct V while computing K scores. | K04 is the serial control. Compare critical path, occupancy and temporary storage at identical tile sizes. |
| K06 · Opening discussion follow-up | **Candidate.** Decode one packed tile once for all rows of a matrix launch. | T14 already shares reads. Compare uncompressed T14, per-row expansion and shared expansion at 2, 4 and 8 rows. Require incremental net benefit. |
| K07 · T12 | **Measured negative.** Under 0.05% of positions passed the exact tail screen on the traced rows. High-byte and page bounds certified 0%. | Defer exact skipping on these texts. Recount only for a changed distribution or tighter valid bound before building a reader. |
| K08 · T12 | **Excluded.** Prior lossy KV variants changed greedy outputs in the [historical tests](ROADMAP.md#not-pursued). | Diego commissioned no lossy options. Keep current KV settings. No test planned. |
| K09 · T7 | **Incorporated.** Splitting value work and merge kept FP32 results bit-identical in fixtures. One row reached about 83% of bus rate. | Plain control. If one row still limits throughput, isolate remaining merge cost against a matched read. |
| K10 · T14 | **Incorporated.** Matrix attention shares a read across rows from 2,048 visible positions for multi-row launches. Query and softmax rounding changes arithmetic. | Preserve the one-row split path. Check IDs and numerical error whenever dispatch changes. |
| K11 · Roadmap | **Candidate.** Choose the matrix reader's span by context length to cut merge overhead. | Sweep spans around the current choice for fixed lengths and row counts. Recheck the crossover with K09. |

## Projections, layout and scheduling

The [early probes](ROADMAP.md#measured-with-a-negative-result), [T6 measurements](../.agents/notes/2026-12-18-lwie-gpu-integer-matrix-probe.md) and [W1 study](ROADMAP.md#next-turn-in-order) concern particular shapes. Treat each proposed floor as conditional.

| ID and origin | Evidence or candidate | Decision, boundary and next test |
| --- | --- | --- |
| W01 · T6 | **Measured negative.** Integer limbs and Q8_0 scale work lost at up to eight columns. | Reopen integer passes at 16+ columns with cheaper scaling. Time the scale step with products and check accumulation error. |
| W02 · W1 | **Inconclusive for tuned kernels.** Two FP32 matrix approaches failed at eight columns. Untuned hand loading cost 0.330 vs 0.254 ms on the gate shape. | Four columns are relatively cheap, eight expensive. Isolate staging stores, activation rereads and occupancy before claiming a lower bound. Keep accumulation accuracy. |
| W03 · Opening talk | **Candidate.** Repack exact weights and scales for aligned tile loads to reduce transactions. | [Weight entropy](../.agents/notes/2026-12-18-lwie-q8-weight-entropy.md) suggests only 4.1% size savings from coding. Compare equal-value layouts on a hot shape, including conversion and peak memory. |
| W04 · Opening talk | **Candidate.** Split a kernel where serial work limits occupancy. | T7 is a precedent. Isolate the serial stage and compare total GPU time including additional dispatch and intermediate traffic. |
| W05 · Opening talk | **Candidate.** Fuse a producer and consumer to remove an intermediate write and read. | Compare the same pair fused and separate. Count bytes, spills and total µs, then check other widths. |
| W06 · Prior probe | **Measured negative.** [CPU weight streaming](../.agents/notes/2026-12-18-lwie-cpu-gpu-bus-sharing.md) displaced GPU bandwidth almost one for one. | Reopen only with spare bandwidth or a cache-resident workload. D08 is distinct. |
| W07 · Roadmap | **Candidate.** Remove host round trips or idle gaps between dispatches. | Tail drafting previously faced extra submission cost. Trace one representative step, then remove one observed gap and measure wall time. |
| W08 · Diego | **Deferred, untested.** Four requests may amortize weights across wider passes. | Outside the standard pair. Estimate memory first, then test a representative wide projection against two pairs and revisit W01. |

## Drafting and verification

[T10 and T13](../.agents/notes/2026-12-19-lwie-speculation-two-sequences.md) share trunk weights across two requests but keep separate lane state and rollback. [T15](../.agents/notes/2026-12-19-lwie-draft-vocabulary.md) and the [current defaults](../.agents/notes/2026-12-19-lwie-speculation-defaults.md) already reduce draft work. The [W2 estimate](ROADMAP.md#next-turn-in-order) and [queued ideas](ROADMAP.md#small-gains-queued) are leads.

| ID and origin | Evidence or candidate | Decision, boundary and next test |
| --- | --- | --- |
| D01 · T13/T15 | **Incorporated.** Lookup and MTP share verification across lanes. The policy prices rows by reader. A context vocabulary reduces draft cost but can lose acceptance. | Control with `context:16384`, including its rejection fallback. Check independent seeds, uneven lane endings, replay and acceptance by request. |
| D02 · W2 | **Candidate.** Share one projection launch across both requests' drafts. | A common command buffer still does per-lane work. Shape proxies suggest 4–5 ms/pass saved, a prediction only. Compare one two-column launch on the actual head with two single-column launches. |
| D03 · W2 | **Candidate.** Batch both lanes' catch-up projections before drafting. | Measure uneven backlogs at 2, 4 and 8 columns against serial catch-up. Check head state and replay after rejection. |
| D04 · Roadmap | **Candidate.** Choose vocabulary size per lane by net acceptance and cost. | The existing fallback handles missing tokens. Replay short prose and long code against fixed sizes and that fallback, counting accepted tokens per unit cost. |
| D05 · T3 | **Candidate.** Feed only the end of long prompts to the head. | Full feed failed to repay prefill at 50k + 1,024. Auto starts the head empty above 8,192 IDs. Compare a suffix with empty and full feed on total latency and acceptance. |
| D06 · Roadmap | **Candidate.** Let head confidence choose draft length. | Compare predicted accepted tokens per pass with current reader-aware policy on held-out traces before changing dispatch. |
| D07 · Roadmap | **Candidate.** Add a second-choice sibling on uncertain prose. | Count rescued rejections against extra verification columns, then test shallow branching with exact per-path state. |
| D08 · Roadmap | **Candidate.** Score a small draft subset in CPU cluster cache using SME. | Check actual working set and core placement first. Measure handoff, scoring and interference with GPU traffic against GPU-only drafts. |
| D09 · Roadmap | **Candidate.** Use two state buffers and deferred replay to remove snapshot copies. | Time copies alone first. Force opposite rejection patterns and compare restored state, accepted IDs, memory and pass cost. |

## Token reuse and exact vocabulary search

[Diego's projection idea](ROADMAP.md#research-precomputing-what-depends-only-on-the-token) relies on a normalized embedding that depends only on the token ID. The complete FP32 table would take 12.3 GB. The inherited study measured **coverage only**. Even high per-token coverage saves the shared matrix read only when every column hits. Partial hits may still save arithmetic.

| ID and origin | Candidate and expected impact | Evidence boundary and cheapest next check |
| --- | --- | --- |
| F01 · Diego | Precompute the first projection for frequent IDs with an exact miss path. | One row costs about 49 KB. The 0.6% estimate is a weight byte fraction. Count all-hit passes on held-out outputs and time the projection at each width before allocating a table. |
| F02 · Roadmap | Add the request's own new IDs to catch identifiers. | Compare incremental all-hit rate over F01 with insertion, eviction and memory costs. Check mixed hits bit for bit. |
| F03 · Roadmap | Project each distinct ID once during prefill. | Compare unique counts and gather/scatter cost against dense projection at the same block widths. |
| F04 · Diego | Store projection and first norm with the embedding for a single lookup. | Isolate lookup, dequantization and norm cost. Compare against a separate F01 table with equal coverage. |
| F05 · Roadmap | Reuse a token-only projection in the prediction head. | Trace dependencies first. Exclude any path needing hidden state, position or history. Time only the independent part. |
| V01 · Opening talk | Treat exact top-20 as a search problem. Seed likely winners from frequent and context IDs to raise the cutoff early. | [Current selection](README.md#sampling-and-the-chat-format) already uses four seeds and exact fallback. Compare rescans and µs against it. Verify the ordered top 20 after penalties against exhaustive scoring, including ties and top-p decisions. |
| V02 · Roadmap | Bound blocks of vocabulary rows to skip low-scoring blocks exactly. | The existing high bits bound individual rows. Count blocks provably below the twentieth score, including bound cost. Fall back to exact evaluation whenever uncertain. |

## Prompt processing and remaining checks

[T11 and T16](ROADMAP.md#pieces-of-the-second-stretch) incorporated block attention and wider FP16 prefill. [Attribution](../.agents/notes/2026-12-19-lwie-long-context-attribution.md) predates some improvements. Recheck a stage's current share before extrapolating its savings. The [remaining leads](ROADMAP.md#next-turn-in-order) include product checks beyond speed.

| ID and origin | Candidate and expected impact | Evidence boundary and cheapest next check |
| --- | --- | --- |
| P01 · Roadmap | Reduce softmax overhead between prefill matrix products. | Time the reduction and synchronization inside one representative tile. Compare reordered work with the same precision and check logits. |
| P02 · T16 | Use 4,096-position blocks where extra scratch pays for fewer staging passes. | [2,048 already costs extra scratch](../.agents/notes/2026-12-19-lwie-prefill-block-width.md). Pair widths at 50k and compare first-token time, peak memory, state and logits. |
| P03 · Roadmap | Block the recurrent update to reduce serial dependencies. | Check equivalence on one layer across a block boundary before timing a long prompt. |
| P04 · Roadmap | Reuse a common prefix across simultaneous requests. | [Count identical initial IDs](ROADMAP.md#to-measure-before-building) first. Shared source material elsewhere gives no prefix saving. |
| P05 · Diego | **Deferred, untested.** Retain prefix KV and recurrent checkpoints across [continuations](ROADMAP.md#research-a-request-that-continues-an-earlier-one). | Cold suite cases cannot establish this gain. Compare checkpoint spacing and replay on one real edit against full prefill, including memory and exact state. |
| P06 · T6 | **Measured negative.** Mixed half and integer products matched the FP16 prefill ceiling before paying for scales. | [T6](ROADMAP.md#not-pursued) covers the tested operand shapes. Reopen for a changed scale path or arithmetic rate. Include scaling in the paired projection probe. |
| C01 · Roadmap | Preserve special tokens in console output. | Compare emitted text with decoded IDs on a tool call. Separate display defects from model behavior. |
| C02 · Roadmap | Verify early model termination with a second lane still running. | Existing stop decisions were unit-tested. Find a natural early end and check the other lane's IDs, stop reason and actual token counts. |

## Codex research during play

These are Codex designs or adaptations, **untested unless recorded below**. The cited hardware and paper results motivate tests. They do not predict this engine's throughput.

### Frozen data, scheduling and normalization

[Apple's Metal compute talk](https://developer.apple.com/videos/play/tech-talks/10580/) describes separate texture and buffer L1 paths and conditional hardware decompression. Check [texture optimization](https://developer.apple.com/documentation/metal/optimizing-texture-data) on this device. Assume neither integer format eligibility nor physical compression, memory savings or speed. The [Metal Performance Primitives guide](https://developer.apple.com/download/files/Metal-Performance-Primitives-Programming-Guide.pdf), pp. 7–9, suggests experiments on tile order and bounds checks.

| ID and origin | Mechanism | Smallest discriminating check and limits |
| --- | --- | --- |
| K12 · Codex | Pipeline K loads at fixed FP32 reduction order. | Compare several depths against the split reader with identical bytes. Check spills, occupancy and bit parity. |
| K13 · Codex | Batch V reads before accumulation. | Vary prefetch depth alone. Separate extra live registers from latency hiding. |
| K14 · Codex | Make merge statistics contiguous. | Time the merge alone on identical partials, including its producer cost before adoption. |
| K15 · Codex | Store a sealed K prefix in a private, GPU-optimized integer texture. | Check format support and bit recovery. Blit once, use shader-read only, no buffer view, shader writes or pixel format views. Leave the live rollback tail in buffers. Compare cold coalesced buffer and texture on zeros, random data and real K. |
| K16 · Codex | Store only sealed V as a texture. | Repeat K15 on V and contrast K-only, V-only and combined paths. Measure prefill blit, peak, counters where available, and actual reader cost at 50k. |
| K17 · Codex | Move sign below exponent with a reversible bit shuffle to expose local regularity. | Compare raw and shuffled texture reads including inverse shifts. Keep bit-exact controls. A data-dependent difference alone cannot establish the hardware mechanism. |
| K18 · Codex | Group texture channels by head to improve spatial locality. | Change channel order only, replay K15 controls and charge both layout conversion and readback. |
| K19 · Codex | Use one finite normalization reference for all FP32 split-reader partials, following [FoldAttention](https://arxiv.org/abs/2609.33410). | Read **all** keys and values. Bound score and accumulator ranges first. Compare reductions and rescaling with T7. Real equivalence cannot establish floating-point parity. Require strict IDs, reject unsafe ranges and use the original path when uncertain. T14 already uses a lazy maximum. Avoid direct half conversion. |
| W09 · Codex | Combine two small recurrent alpha and beta projection grids into one dispatch. | Check both columns at every recurrent layer. Time against separate dispatches with identical loads, FMA order and barriers. |
| W10 · Codex | **Deferred.** Apply integer textures to immutable Q8 blocks. | Reopen if K15 controls show an advantage for realistic data. Compare unchanged quantized bytes and scales against aligned buffer loads. |
| P07 · Codex | Use Morton order across output tiles for better cache reuse. | Compare existing traversal at fixed shape, first on full tiles with long reused prefixes. Account for edge tiles and walk overhead. |
| P08 · Codex | Specialize full tiles with static extents. | Pair with dynamic slices on aligned shapes. Keep dynamic edge handling and check every boundary. Cross with P07 only after isolated effects. |

### Prefill traffic and working storage

The [workspace](src/prefill.rs), [hybrid dispatch](src/native_hybrid.rs), [activation](src/prefill.metal) and [half conversion](src/prefill_half.metal) expose the following opportunities. These estimates concern bytes passing through kernels. Cache behavior and overlap determine elapsed time.

| ID and origin | Mechanism | Smallest discriminating check and limits |
| --- | --- | --- |
| P09 · Codex | Keep the exact FP32 SiLU-times-up expression and write the rounded FP16 down operand directly. | On 31 full layers, 8 × 50,000 × 12,288 × 31 is about 152 GB of nominal traffic or 0.51 s at 300 GB/s. Compare half bits, activation plus staging and down output. Guard geometry, tails, MTP and all other precision paths. |
| P10 · Codex | Fold P09 into the up projection's cooperative tensor epilogue with gate ready. | Compare with P09 alone. Use a distinct destination while any up group can still read X. Check spill cost and exact rounding. |
| P11 · Codex | Stage a half input once for adjacent gate/up, QKV/Z or Q/K/V projections. | Start with gate/up. Explicitly group consumers of an immutable producer. A reused address cannot prove unchanged contents. Check barriers, input generation, stride and padding. |
| P12 · Codex | Pack disjoint mixer and FFN scratch lifetimes as in transient graphics memory allocation. | Build a fixed interval map with automated overlap checks for both mixers, padding and MTP concatenation. Then compare 4,096 vs 2,048 positions at matched peak, with and without P09. |
| P13 · Codex | Invert the loops over 4–8 blocks so each layer's staged weights serve several 2,048-position blocks. | Model bytes and peak first. Keep FP32 residuals per group and preserve each layer's recurrence, attention order and exact dependencies. Compare saved staging to residual traffic before implementation. |

### Exact search for two requests

The [paired pass](src/speculate.rs) projects both columns over the full vocabulary even in greedy mode. The [single-column filter](src/vocab_prune.metal) already proves an upper bound from the high nibbles. Its success on one column does not tell us the cost of the union across lanes.

| ID and origin | Mechanism | Smallest discriminating check and limits |
| --- | --- | --- |
| V03 · Codex | Read each high block once for both plain columns. For each lane get an exact score for the best proxy. Refine the union of rows that could win either lane. | At 248,320 × 4,096 × 0.5 bytes, the low plane alone represents about 509 MB or 1.7 ms at 300 GB/s before refinement. Count survivors and measure against the existing full two-column kernel. Use strict less-than rejection, preserve tie order and dense fallback, and limit this version to greedy callers that need no logits. |
| V04 · Codex | From [block-max retrieval](https://www.antoniomallia.it/uploads/SIGIR24.pdf), reduce per-row bounds to a maximum per contiguous tile and skip whole refinement launches only when both lanes certify the tile. | Measure the fraction of eliminated tiles and the cost of reduction and compaction on real hidden states. Mixed signs prevent importing sparse positive-weight bounds. Compare dense and filtered costs by regime as in [exact inner-product search](https://arxiv.org/abs/1706.01449). |
| V05 · Codex | **Deferred.** Explore a [vector index](https://arxiv.org/abs/2608.27460) solely for scoring promising seeds early. | Retrieval recall cannot certify exact top-k. Reopen only if seed quality limits V03 or V01 and index memory is justified. Retain independent conservative bounds or a full scan for every remaining row. |

## Round 0 evidence

### 2026-12-19 · Opening wave

Paths below are relative to the repository's local `.build/lwie/`. Raw files stay outside Git. Durable summaries here and in the development log identify the scope and limits of each result.

- **M01, setup.** Stock b13368 (`7b923e60`) built with embedded Metal. `coordinator/build` and `coordinator/build.log` record the build. The pinned Q8_0 and verified Gutenberg source produced six 50,000-ID inputs matching every reference hash (`coordinator/check-prompts.py`, `coordinator/prompt-ids.log`). Output identity and like-for-like timings still need paired runs.
- **F01–F03, analysis.** `projection/coverage.py` and `projection/coverage-with-prompts.jsonl` count all-column hits in 1,023 paired plain steps. A 256-row online LRU found 720, 447 and 614 on code, prose and license. These are counts on inherited outputs. Projected memory for 49,408 bytes per row is 12.65 MB. Decode must keep its own precision provenance.
- **F02, quick prototype.** `projection/measurement-plan.md` and `projection/first-cache-green.log` cover actual weight projections and 81 paired trials. Both lane orders, repeated IDs and mixed writes passed the component bit check. Median hot savings were about 201 µs per pair, with a large upper tail. Insertion cost remains unresolved. Repeat under verified idle conditions because the process-list diagnostic failed. No product claim.
- **K09, component attribution.** `attention/plan.md` and `attention/baseline.log` record 25 samples on synthetic 50k FP16 caches. The single-row split reader and K+V stream took roughly 823 and 681 µs/layer. The spread limits this to a coarse estimate. K03 or K04 alone could save roughly 36 µs/layer at 1.12× in a pure stream before decode costs.
- **K12–K14, inconclusive.** `attention/sweep.log` covers 32 pairs per configuration. An A/A median absolute deviation of 9.34 µs/layer exceeds the 4 µs target. Apparent 5–6 µs changes remain unmeasured. Isolate the merge and separate memory order from prefetch depth before deciding.
