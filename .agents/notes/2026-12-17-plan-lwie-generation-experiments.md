# Plan the next LWIE generation experiments

The [generation research log](2026-12-17-lwie-generation-research.md) was reviewed on 2026-12-17 against the code it describes. This entry records what that review derived and the ordered steps it left for the next agent. **The initial review did not make new measurements.** Figures marked *derived* come from prior runs; subsequent results are separated from the original plan below.

## Execution status

The calculations and gates below are the original plan. The subsequent measurements are in the [research closeout](2026-12-17-lwie-generation-research.md#round-closeout-what-is-settled).

| Step | Outcome |
| --- | --- |
| 0. Noise floor | [Complete](2026-12-17-measure-lwie-decode-noise.md): twice median noise was 0.245% short and 0.083% at 3,000 in same-session replay. |
| 1. One-position profile | [Complete](2026-12-17-profile-lwie-validated-decode.md): long-context attention accounted for most of the added time. [Alpha/beta fusion](2026-12-17-fuse-lwie-recurrent-gate-projections.md) cleared the A/B threshold; [the recurrent-output layout](2026-12-17-test-lwie-recurrent-output-layout.md) did not. |
| 2. Multi-position attribution | [Complete; stop gate triggered](2026-12-17-attribute-lwie-batch-verifier.md). Shared projections dominated. Do not proceed to steps 3–5 in this round. |
| 3–5. Batch changes, lookup acceptance and shipping A/B | Not run after the gate. The earlier verifier, rollback and oracle results remain controls, not evidence of real accepted-token speed. |
| 6. Long-context evidence | Stage attribution is complete under step 1. The existing two-round, FP32-K/V comparison remains preliminary. Five alternating pairs and the comparator-default-K/V row are pending. FP16 K/V in LWIE is a separate maintainer decision, not an open implementation task. |

**Scope** is the log's scope: single-stream greedy generation after the first token, OmniCoder-9B Q8_0, Apple M5 Pro, Metal. Weights, deployed precision, draft networks, multi-stream serving and prompt processing stay closed.

## What the review derived

1. **Single-position decode sits near the memory ceiling.** 8.43 GB of logical weights per step at 32.97 tokens/s is about 278 GB/s (*derived*). Apple lists [307 GB/s of memory bandwidth](https://www.apple.com/macbook-pro/specs/) for the M5 Pro. The instrumented profile is proportional to bytes as well: 31.66 ms for the four projection groups is about 266 GB/s. A further single-position kernel rewrite, the remaining non-FFN projections included, should be expected to return what the FFN rewrites returned: under 1%.
2. **A four-position step costs about 2.2 single steps, and the isolated kernels do not explain it.** The [accepted-token test](2026-12-17-measure-lwie-accepted-tokens.md) ran 24 batches plus 3 sequential tail steps for the four-position oracle, which gives about 69.7 ms per batch (*derived*; the [batch diagnostic](2026-12-17-verify-lwie-batch-positions.md) measured 69.19 ms). The same arithmetic gives about 151 ms for eight positions. A sequential step in that build was 32.0 ms.

   | Part of a four-position step | Basis | ms (*derived*) |
   | --- | --- | ---: |
   | FFN gate/up, 32 layers | 0.384 ms isolated per layer | 12.3 |
   | FFN down, 32 layers | 0.268 ms isolated per layer | 8.6 |
   | Vocabulary | 4.83 ms isolated | 4.8 |
   | Mixer projections | 9.26 ms single, scaled 1.35× like FFN down | 12.5 |
   | **Explained** | | **38.2** |
   | **Unexplained** | 69.7 − 38.2 | **about 31** |

   The isolated and instrumented figures come from different runs, so the table is a guide to where to look, not a result.
3. **At four positions the batch path encodes 2.5 times as many dispatches as the sequential path.** Counting [`BatchDispatch::encode`](../../inference/src/batch.rs) against [`Forward`](../../inference/src/forward.rs): 397 dispatches for one position, 601 for two, 1,009 for four and 1,825 for eight, with checkpoints. Only the Q8 projections share a dispatch across positions. The recurrent chain (four dispatches and four barriers), attention (two and two), residual RMS, embedding and token selection are encoded once per position, and each recurrent layer saves `n − 1` checkpoints of about 2.2 MB.
4. **The batch path does not use the validated single-stream kernels.** It projects FFN down and the vocabulary through the generic `lwie_q8_two/four/eight` kernels and writes full logits for every position. `ffn-down-tile` and `vocab-prune` do not apply to it.
5. **Break-even follows from the step ratio.** With `T1` the sequential step and `Tn` the batch step, speculation is faster only when the mean accepted run, anchor included, exceeds `Tn / T1`. Today that is 2.18 of 4, or 4.72 of 8 (*derived*). At `T4 / T1 = 1.4` it would be 1.4 of 4, and the four-position ceiling would rise from about 57 to about 94 tokens/s.
6. **The lookup result does not describe a workload.** `measure_accepted_quijote_tokens_against_sequential` in [`native_model.rs`](../../inference/src/native_model.rs) loads a 128-token context and a 13-ID prose prompt. Zero proposals there says nothing about output that repeats its input, which is the common case for a coding model asked to edit a file.
7. **Attention explains most of the long-context slowdown.** The step grows from 30.3 ms on the short prompt to 37.9 ms at 3,000 tokens (*derived*). Eight attention layers at about 0.8 ms each are about 6.4 ms of that 7.6 ms.
8. **The llama.cpp comparison is below the log's own acceptance rule.** It used two sequential runs per engine, not alternating runs, and set the comparator to FP32 K/V.

## Rules for every step

- Keep the log's acceptance rule: an isolated kernel win, a logical-byte reduction and a tokens/s gain are three different claims. A gain needs matching output IDs and decoded bytes, alternating runs from the same resident state, and at least five pairs.
- Report the median paired difference with its minimum and maximum, not two medians. A gain smaller than twice the noise floor of step 0 is recorded as *not shown*.
- Run with exclusive GPU access, on mains power, with Low Power Mode off. Record the build features and the command.
- Measurement code stays in an `#[ignore]` test or behind a Cargo feature. The default build does not change.
- One step is one change and one pull request, as [DEVELOPMENT.md](../../DEVELOPMENT.md) says, with a log entry that states the result **even when it is negative** and the decision taken at the step's gate.
- Stop at a gate that says stop. Do not start the next step to rescue a failed one.

## Steps

### 0. Measure the noise floor

Run the [validated configuration](../../inference/README.md#validated-q8_0-decode-settings) against itself: seven alternating pairs of the short Quijote prompt at 100 tokens, then seven at the 3,000-token prompt with `kv-shared`.

- **Output:** the median absolute paired difference and its range, in tokens/s and in percent, for both contexts.
- **Gate:** none. Every later step uses these two numbers as its threshold.

### 1. Re-profile one position, by bytes

This is the log's own next step with one column added. With all validated features on, time each stage of a single decode step at the short prompt and at 3,000 tokens: mixer projections (recurrent `qkv`, `z`, `alpha`, `beta`, `output`; attention `query_gate`, `key`, `value`, `output`), FFN gate/up, FFN down, vocabulary, and everything else together. For each projection stage, compute the logical bytes it reads from the tensor shapes (`rows × columns / 32 × 34`) and report `GB/s = bytes / time`.

- **Output:** a table of stage, ms, bytes and GB/s, plus the total and the unattributed remainder.
- **Gate:** if every projection stage is within 10% of the same GB/s and the remainder is under 5% of the step, close single-position kernel work, the non-FFN projections included, and record it. Otherwise continue only with the stage whose GB/s is lowest, using the log's method: a read-only reference, unchanged arithmetic, matching output, then an end-to-end A/B.

### 2. Attribute the multi-position step

In a `batch-verify` build, measure one `BatchDispatch::encode` step for 2, 4 and 8 positions from the same resident state, and split it into these classes:

| Class | How to isolate it |
| --- | --- |
| Checkpoint saves | Time the step with `checkpoints` set to `None` and to `Some`. The parameter already exists. |
| Shared projections: mixers, gate/up, down, vocabulary | Encode the projections of one class twice in a row and take the difference. They are pure functions of their inputs, so the output does not change. |
| Per-position kernels and barriers: recurrent chain, attention, residual RMS, embedding, selection | The remainder. Split it further with GPU timestamps at pass boundaries if the profiler in `.tmp/lwie-runs/` supports it. |

Do not repeat a kernel that updates in place (convolution, recurrent step, residual RMS). State the method used and how much it perturbs the total.

- **Output:** for each width, ms and dispatch count per class beside the *derived* column of the table above, and `Tn / T1`.
- **Gate:** the largest class decides step 3. If no class other than the shared projections exceeds 10% of the step, the batch route is limited by arithmetic, not by structure: record that and stop the route.

### 3. Cut the dominant class, one change at a time

Take only the variant that step 2 points to. After each, run `known_positions_match_sequential_logits_and_state` and `rejected_candidate_does_not_change_the_accepted_state`, then the oracle rows of the accepted-token test.

- **3A, per-position kernels.** Positions are independent for residual RMS, embedding, token selection, recurrent input preparation, recurrent output gating and attention: the shared projection writes every K/V slot of the batch, and once head preparation has run for all positions each one reads only its own prefix. Encode each as one dispatch over all positions. The convolution and the recurrent step are causal across positions. The recurrent step is independent across state rows, so one dispatch can walk the positions in order for each row, reading and writing the state once. Keep each position's operation order so the results stay equal to the sequential kernels.
- **3B, checkpoints.** Save the state once before the batch, or write the new state to a second buffer. After a rejection, replay only the recurrent chain for the accepted prefix from the projections still in scratch. This reads no weights.
- **3C, FFN down and vocabulary.** Bring the tiled down kernel to the batch path. For the vocabulary, verification needs each position's winning ID, not its logits: seed the exact bound of `vocab-prune` with the exact score of the token proposed for the next position. The last position has no proposal and keeps the normal seeds.
- **3D, mixer projections.** Only if they scale worse than FFN down: find what differs between the two uses of the same kernel.

- **Output:** `T4 / T1` and `T8 / T1` before and after, and the oracle tokens/s.
- **Gate:** continue to step 5 when `T4 / T1` is at or below 1.5. If two variants in a row move it by less than the noise floor, stop and record the ratio reached.

### 4. Measure lookup acceptance offline

This step needs no GPU beyond recording reference outputs, and can run before step 3. Greedy decoding is deterministic and the verifier is exact, so acceptance can be computed from token IDs alone.

1. Build a prompt set and record each prompt's SHA-256, as the 3,000-token benchmark did:
   - whole-file edits: a source file of 300 to 1,500 tokens with a request to apply one small change and return the file;
   - a symbol rename across a file;
   - continuation of repetitive code, such as a table of test cases;
   - free code generation from a short instruction, as a low-repetition control;
   - the Quijote prompt, as the prose control.

   Pass exact IDs with `--ids` so another engine can replay them. If an edit-style answer needs the chat template, tokenize the templated text once and keep the IDs.
2. Record the sequential `output_ids` for each prompt with the validated build, for as many tokens as the console allows.
3. Write a CPU simulator that mirrors the loop of `measure_accepted_quijote_tokens_against_sequential`, with its `lookup` and `agreement`. It must reproduce zero proposals on the Quijote case before any other number is trusted.
4. For each prompt report the share of steps with a proposal, the mean accepted run, and the predicted rate `Σ keep / Σ cost`, where a step costs `Tn` with a proposal, `T1` without, plus the restore time after a partial rejection. Use the measured `T1`, `T4` and `T8` of step 2, then the target ratio of step 3.
5. In the simulator only, compare proposer variants that cost nothing at run time: suffix lengths, the most recent against the longest match, 3 against 7 proposed tokens, and continuing from the previous match position after a fully accepted batch.

- **Output:** one table per variant, by prompt class.
- **Gate:** continue to step 5 only if the best variant predicts at least +10% on the edit classes at the ratio step 3 reached. A prediction below that closes the lookup route for this round; draft networks stay closed.

### 5. Run the end-to-end A/B

Wire the chosen proposer to the verifier behind `batch-verify`, with the sequential path taken whenever there is no proposal. Compare against the **validated sequential configuration**, not against the sequential path of the `batch-verify` build.

- **Output:** tokens/s by prompt class, accepted and rejected counts, restores, and identical IDs and bytes for every prompt.
- **Gate:** it is a win when the edit classes gain more than twice the noise floor and no class loses more than the noise floor. Then, and only then, document the option in the inference README as opt-in.

### 6. Tighten the long-context evidence

No new kernel is planned here; the log's exact attention routes are exhausted.

1. Repeat the 3,000-token comparison with at least five alternating runs per engine.
2. Run the comparator a second time at its default K/V cache type, as its `--help` prints it, and report both rows.
3. Profile the step at 3,000 tokens by stage, as in step 1, to confirm or correct the attention share derived above.
4. Ask the maintainer whether an opt-in FP16 K/V cache is inside the scope. It halves the attention traffic and changes the outputs, so it is a decision, not a task. Do not implement it unasked.

## Order

Steps 0, 1 and 2 come first, in that order. Step 4 is independent of step 3 and may run beside it. Step 5 needs both gates. Step 6 is independent of the batch route and can close the round.
