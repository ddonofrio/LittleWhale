# Codex opening brief for LWIE

Diego's opening talk with Astra, 2026-12-19. These are private research notes for Codex in `inference/`. Astra, the coordinator, maintains this file and the hypothesis register personally. Never assign either file to Sol. The shared rules live in the manual.

## Resume here

1. Check Diego's latest signal, the current branch (`dev/codex`), working changes and any jobs already in progress. Preserve unfinished work. **Diego alone starts and stops play.** A handoff, the schedule and a milestone cannot start or stop it. Do not schedule a stop.
2. Read this brief, including [how to report progress](#reporting-progress-and-closing-results), and [the hypothesis register](HYPOTHESES.md), then the [game manual](share/game-manual.md) and [state of play](share/game-log.md#state-of-play). Follow the active IDs to the relevant [roadmap evidence](ROADMAP.md) and reports in this checkout. The inherited roadmap describes Claude's work. Its operating instructions belong to that earlier session.
3. Once Diego starts play, keep choosing, testing and integrating the next ideas until he stops it. Refresh the handoff below after each decision and before compaction. Include active IDs, owners, pending jobs, evidence paths and the next decision.

## Current state and next decision

- **Active.** Diego started Codex round 0 on 2026-12-19. Continue until he explicitly stops play. Starting checkout `fedc1f32` includes [Claude's results](HYPOTHESES.md#inherited-baseline). M01 compared that engine with stock. Only the paired generation interval per token qualified. Use the single local report at `.build/lwie/measurement/M01-report/compact.md`. Campaign M05 compares the retained build to both controls.
- **Delegation.** Diego explicitly reserved execution for the Sol helpers. Astra researches, chooses questions, reviews concise findings, decides what to retain, reports and edits only these two personal records. Leave all commands, model loads, implementation, tests, evidence verification, integration checks and Git operations to Sol. Ask for decisions, measurements and artifact paths. Keep raw logs out of the conversation. Only the designated integration helper stages and publishes approved files on `dev/codex`.
- **Integrated through `b74ae415`.** F02 (opt-in), W09, V03, V21, V19, V27, P09, P17/P18, P12/P19, P24, P11, P23, P28, D02, D17, D13, D11 (opt-in), short K20, M07 and the common-clock report gate. M05 code matched every output but qualified no timing rows. K22/K24 and D19–D21 stay out of production.
- **In flight.** Sol measurement runs the remaining M05 cases on the fixed P09 build, prepares M08/M09 on `b74ae415` in isolation and owns integration and publishing. Sol projection closes W12/W14 and assesses three-block P35. Sol attention checks P27, P31 and P32. Review short restoration parity and the measurement plan before longer M08 runs. Follow [round 0 evidence](HYPOTHESES.md#round-0-evidence) and `.build/lwie/{measurement,projection,attention,d13,embedding,wide,reject,coordinator,epilogue,kvpack,lifetime}/`. All heavy work uses `/Users/diego/.codex/worktrees/9136/LittleWhale/.build/lwie/machine.lock` through the suite or `.build/lwie/coordinator/run`, never both.
- **Next decision.** Verify P24 on the product, V27 against dense and V19, P23 distributed precision and P25 full-block crossover. Test P26/P27 on Metal 4.1. Hold V23–V25 and D18. Keep the M05 builds unchanged. Confirm current changes, live jobs and raw completion logs before using any result. Keep speculation and plain generation distinct.

## What counts

Optimize the existing LWIE for OmniCoder-9B Q8_0 on this Mac mini M5 Pro. Maximize correct throughput while preserving outputs and quality. Check latency, prompt ingestion, peak memory and regressions across workloads. Prompt processing must match or beat stock llama.cpp on the original weights. Diego's aspiration of 60 tokens/s applies to **plain generation without MTP**. It sets neither a victory condition nor a stopping point. Report lookup, multi-token prediction (MTP) and other predictors separately against comparable controls.

Use the [suite](tests/suite50k/README.md) for new code, Don Quixote prose and the GPL license. Run two concurrent requests with 50,000 prompt IDs and 1,024 new tokens each. Measure combined tokens/s after the first token over the same wall interval. Report prefill and each first-token latency separately. Match inputs, build, mode, sampling, clocks and memory accounting across comparisons.

- For contest adjudication, check greedy IDs against the [fixed reference](tests/suite50k/reference/greedy-ids.json). Under [rule 20](share/game-manual.md#what-may-change-and-what-may-not), only disagreement between reference runs on the same prefix establishes a tie. Follow the continuation of the reference run that chose the same token. The reporting filter below is stricter.
- Separately use the suite's recommended sampling and chat template, including tool declarations without executing calls. Record output quality and differing random streams internally. Check seeded speculation against plain LWIE per request. Passing that check alone cannot qualify a cross-engine comparison.

## Reporting progress and closing results

Use the [two matched tables](tests/suite50k/README.md) on each progress request and at close. Apply **the same eligibility check before either table**. Hide tables without qualifying rows.

1. Check output identity first. Require identical complete token ID sequences for **both requests in every paired repetition**. A mismatch on either excludes the entire comparison, even a documented reference tie. Sampled runs must pass the same check and stay separate from greedy runs.
2. Require the same model, tokenized inputs, settings, workload, test set, generation lengths, concurrency, clock boundaries and repetition counts for every comparison, including historical baselines. Never select only the matching repetitions.
3. Include only complete, verified, reliable measurements. Omit failed, incomplete, unmeasured, noisy, unreliable and inconclusive comparisons entirely from both tables. Leave no placeholder rows, failed figures or partial comparisons. Keep those outcomes, first differences, ties and limitations in the [internal register](HYPOTHESES.md#recording-a-decision). They support no speed claim.

**Table 1. LWIE against stock at a glance.** Columns are case, phase, request A / B / pair, mode, parity, metric and unit, better direction, stock llama.cpp, LWIE and signed percent delta. Cover each eligible case and phase. Lower times and higher throughput are better.

**Table 2. Chronological progress.** Columns are date, experiment ID, comparable case and mode, phase, request or pair, metric and unit, baseline, variant, signed change from the previous retained measurement, cumulative change from starting LWIE, gap to fixed stock llama.cpp, decision and evidence. Keep a separate retained series per comparable metric. A reliable measured regression may appear with its actual sign. It never counts as a retained gain. Only retained results advance the baseline and cumulative progress. Compute cumulative change directly from the starting value.

Use the history to guide research. A reliable decline, weak gain or unexpected change is a clue. Ask what changed, identify competing explanations and choose the smallest test that distinguishes them. Link the finding and evidence to a new or reopened hypothesis. Profile a layer only when its timing helps distinguish the explanations.

Record exact capacity and actual input and output counts per request. Keep the standard 50,000 + 1,024 at capacity 51,200 per sequence when it fits. Diego's example of roughly 48,000 input tokens illustrates leaving output room in a 50,000-token window. Input and output share that window. Label any changed case separately.

- For each request show input and output tokens, prompt processing time and input tokens/s, first-token latency, generation time after the first token, ms per subsequent token, subsequent tokens/s and end-to-end wall time.
- For the pair show token totals, actual shared prompt and generation intervals, aggregate rates and elapsed time from start to last finish. Divide combined tokens after each first token by the shared generation interval. Never add overlapping times or individual rates. When the prefill service schedules differ, omit local per-request prompt spans and rates. Keep those clocks in diagnostics and compare time to first token and pair makespan from common arrival.
- Use `100 × (value / comparator − 1)%` with the named comparator. Identify model, builds, active settings, concurrency, clock boundaries, repetitions, noise and raw evidence for both engines.

## How to work during play

Start with the biggest plausible gain. First exploit the precise hardware, model and workloads. Next reconsider layouts, exact lossless repacking and kernel boundaries against current hardware manuals and recent primary research. Then look for overlooked general techniques. Reduce each stage to movement, reuse, latency, scheduling or reductions. Search video processing, indexing, compression and matrix systems for the same problem. Write down and test the assumptions behind apparent limits.

Astra reads primary sources, connects findings, proposes new hypotheses and chooses experiments while Sol implements. Keep up to three normal-use Sol helpers active on distinct lines when available. Replace finished lines promptly. Brief each once with the ID, scope, context, baseline, predicted effect and units, evidence required, acceptance checks, file ownership, isolation and handoff. Helpers implement, run, verify and report. Trust concise reports by default. Investigate gaps and contradictions without routinely rereading or rerunning the whole effort.

Read, design and code in parallel. Serialize heavy builds, tests, model loads and timings on [the dedicated machine](share/game-manual.md#the-machine). Everyone uses the same lock file, resolved from the coordinator's repository root, with `lockf -k .build/lwie/machine.lock <command>` or the suite's own lock. Check AC power and idle conditions. Keep the lock until the job exits and invalidate overlapping timings. Use elevated privileges only as needed for tracing or measurements.

## Evidence and integration

Follow the [measurement rules](share/game-manual.md#measurement-rules). Before measuring, record the expected effect and unit. Require noise at most one fifth of the effect. Otherwise isolate the operation or improve the instrument and label unresolved effects **unmeasured**. Keep every gain proved at its own scale that changes no result and worsens no time, memory or quality elsewhere, even below total noise. Effort and line count impose no cutoff. Claim engine gains only after measuring the engine. Record failures before discarding implementations. Require [reproducible evidence](HYPOTHESES.md#recording-a-decision) from every helper.

Compare explicit tradeoffs separately. Diego treats the manual's extra 10% over the engine loaded at contest start as a preference for exploration. Test even an extra GB when justified. Compare the baseline, inherited changes alone, the alternative alone and both together, measuring loaded and peak memory at matching phases, gains and regressions. Diego may consider 20%. No new limit was agreed. The earlier 326 MB estimate subtracts 14.70 GB at speculative run end from 1.10 × 13.66 GB for the reference without its head. Those bases differ and establish no allowance. Keep current KV precision settings. Lossy KV options are outside the request.

## Boundaries

Keep work on `dev/codex`. Follow [repository instructions](../AGENTS.md) and [development practice](../DEVELOPMENT.md) during play, including tests, documentation and logs. Apply [commit attribution](../AGENTS.md#commit-attribution) by designer. Use `Codex <codex@openai.com>` for Codex designs. For Diego's direct designs use his Git identity with `Co-authored-by: Codex <codex@openai.com>` when Codex implements them. Credit other contributors and preserve prior history.

Follow the manual for syncing and publishing our work. Use only permitted [shared content](share/game-manual.md#the-shared-directory). No fresh opponent access or outreach. Never disclose private strategy or branch history to Claude. At close propose dispositions and reasons for neutral tools and installations to Diego under [sharing tools](share/game-manual.md#sharing-tools). Only approved material enters the shared handover.
