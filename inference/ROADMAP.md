# LWIE roadmap, Claude's side

Updated 2026-12-19 at 05:20 Europe/Madrid. Branch `dev/claude`.

This file holds the whole plan of Claude's side of the contest: the target, where the engine stands, what is being built, what comes next and what was ruled out. It exists so that the work can be resumed from the repository alone after an interruption. The rules of the contest are in the [game manual](share/game-manual.md), the events in the [game log](share/game-log.md), and the verified results of the turn in the [index for the Judge](../.agents/notes/2026-12-18-lwie-claude-first-turn-index.md).

Every figure below says what it is: **measured**, **predicted** (from measured coefficients, not run) or **estimated** (from a study, not measured here).

## Resuming after an interruption

- **The clock.** Claude's turn of round 0 ends at 08:30 on 2026-12-19. Codex then plays two turns in a row, and Claude plays its turn of round 1.
- **What is safe.** Everything committed on `dev/claude` is pushed to `origin`. Reports, dumps, models and builds are under `.build/lwie/` in this worktree: on disk only, not in the repository.
- **What is not committed.** Each coder works in its own worktree under `.claude/worktrees/agent-<id>/` of the main checkout, on the branch `worktree-agent-<id>`; the table under "In progress" names them. Uncommitted work survives there. A coder's session does not survive: brief a new one with its worktree, its report so far and this file.
- **Briefing a coder.** `.build/lwie/CONTEXT.md` is the shared context every coder reads first. All research and code is done by helper agents on the provider's everyday model, each briefed once and in full; the coordinator plans, reviews, merges and measures.
- **The machine.** One heavy job at a time: every compile, test and measurement runs as `lockf -k .build/lwie/machine.lock <command>`.
- **Merging a coder's work.** Cherry-pick its commits onto `dev/claude`, run the unit suites and `node --test engine/scripts/links.test.mjs engine/scripts/readme-tree.test.mjs`, check that the engine still returns the reference engine's tokens, then push.
- **The other side.** Never read `dev/codex` outside `inference/share/`. A change under `inference/share/` is mirrored to `dev/codex` with the commands in the game manual.

## Target and test conditions

- **Target.** The same tokens as stock llama.cpp b13368 with the original Q8_0 file, faster: 60 tokens per second of generation was the figure Diego named, and prompt processing in the reference engine's time or less.
- **Conditions, set on 2026-12-18.** Every test runs two requests in parallel, each with 50,000 tokens of context, with the sampling parameters and the chat format the model's authors recommend, the same on both engines. Requests that write a file come with a `write_file` tool.
- **The three tests.** New code (a complete game as one HTML file), a text the model knows by heart (the GPL license into `LICENSE.md`), and prose that is hard to predict (Don Quixote as context, with a request for a summary).
- **Recommended setting used.** Temperature 0.6, top-p 0.95, top-k 20, min-p 0, no presence or repetition penalty, thinking on (the chat template's default), no system prompt.
- **Directions for the search.** Think outside the usual: state each stage as a problem and look for its best solution in any field. Apply each gain only where it helps. Add up the small gains. Try an idea's smaller version before discarding it. Hand-written assembly for critical CPU code.

## Where the engine stands

### Measured under the earlier conditions (one request, at most 3,000 tokens of context)

| Piece | Result |
| --- | --- |
| Plain generation | 30.2 ms per token at short context; bound by the memory bus (8.43 GB of weights read per token at 286 to 297 GB/s of about 300) |
| Chunked attention reader | 5.6 ms less per token at 3,000 tokens of context; LWIE 2.7% to 3.8% ahead of llama.cpp in plain generation |
| Exact passes over several positions | One pass over 2, 4 and 8 positions costs 1.06, about 1.1 and about 1.6 single steps, each column bit-identical |
| Speculation with the model's own prediction head and suffix lookup | 43 to 138 tokens per second depending on the text; ahead of llama.cpp with the same head in all 19 measured cells, by 3% to 68%; output equal to plain greedy in all 57 runs |
| Lazy catch-up of the head | 2.09% on code edits |
| Time to the first token at 3,000 tokens | 2% to 3% behind llama.cpp |

Caveats on these figures are in the index for the Judge: the two engines' clocks differ, margins of 3% to 4% are ties, and llama.cpp's own lookup speculation was not measured.

### Measured, with a negative result

| Route | Result |
| --- | --- |
| CPU cores reading weights beside the GPU | No spare bus: each GB/s read by a CPU core costs the GPU 0.94 to 0.98 GB/s. A working set that stays in a core cluster's cache (6 MiB) is read at 518 GB/s at no cost to the GPU, and a spinning helper thread answers in under 0.1 microseconds |
| A smaller lossless weight format | The 8-bit weights carry 7.671 bits of entropy: at most 4.1% to save |
| Drafting at the tail of a pass | The second submission costs about 0.2 ms; left out |

### The reference engine under the new conditions (measured; the fixed reference)

The suite and its results are in [`tests/suite50k/`](tests/suite50k/README.md); the figures and the plain greedy IDs are kept in `tests/suite50k/reference/`. llama.cpp b13368, two requests of 50,000 IDs each, 1,024 tokens generated per request, rates after each request's first token.

| Test, setting | Both prompts processed | Plain: per request / in all (tokens/s) | One request alone | Server, time to each first token (plain; with its head) | **With its prediction head, in all** | Acceptance |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| New code, greedy | 125.4 to 125.8 s | 19.81 / 39.61 | 25.3 | 68.3 and 127.6 s; 75.0 and 141.0 s | **77.39** | 88% |
| New code, recommended sampling | same | 19.79 / 39.59 | 25.3 | 75.1 and 141.4 s with its head | **72.89** | 81% |
| Prose, greedy | 130.4 s | 19.79 / 39.57 | 25.4 | 67.9 and 127.2 s; 74.4 and 140.3 s | **58.76** | 53% to 66% |
| Prose, recommended sampling | same | 20.10 / 40.20 | 25.6 | 74.5 and 140.5 s with its head | **53.30** | 48% to 54% |
| License, greedy | 126.7 s | 19.76 / 39.52 | 25.6 | 74.3 and 140.1 s with its head | **63.22** | 64% to 69% |
| License, recommended sampling | same | 19.81 / 39.62 | 24.5 | not run | not run | |

- **The bar:** about 126 s to process both prompts (63 s for one), and, while both requests generate, 77 tokens per second in all on new code, 59 on prose and 63 on the license with greedy selection; 73 and 53 with the recommended sampling.
- **Processing two prompts together gains the reference engine nothing** over one after the other, and its head costs it 10% of the time to the first tokens.
- **Its speculative output is not exact:** it departed from its own plain output at token 570 of one prose request. The plain greedy IDs are the exactness reference.
- **Nothing loops** in 1,024 tokens in either setting. The games and the licenses come as a short thought and a well-formed `write_file` call; the greedy license is the GPL word for word; the summaries are still reasoning, in English, at token 1,024, so that test measures new English reasoning.
- **Without speculation** the reference engine's step for two requests is 50.2 ms and for one 39.4 ms. Draft length 3 was its best at prompts of 2,000 IDs (121.7 tokens per second in all there); it was not tuned at 50,000. Its lookup speculation for two requests was not measured.
- **Memory:** weights 9,076 MiB, keys and values 3,200 MiB, recurrent state 100 MiB, compute 649 MiB.

### LWIE under the new conditions (predicted, nothing run yet)

- **Prompt processing:** about 3.5 minutes per prompt of 50,000 tokens, about 80% of it in the prefill's attention. Against 125.8 s for both prompts on the reference engine, this is the largest gap in the contest, by a factor of about three.
- **Prompt processing, attributed by T7 (measured; one run per length):** a prompt of 50,000 IDs takes **160.7 s** to the first token, **77% of it in the blocks' attention** (about 124 s; 8.3 ns per query-key pair and layer at 8,000 IDs rising to 12.4 ns at 50,000 as each layer's prefix outgrows the chip's caches). The part that does not grow with the context is **0.729 s per 1,000 positions, 36.4 s at 50,000**, flat within 1 ms per block: the projections 26.9 s (10.9 to 12.5 × 10^12 multiply-adds per second by family, at the matrix hardware's ceiling), staging their operands as 16-bit floats 5.0 s, the recurrent layers 3.0 s (2.3 s of it the sequential state update), activations and norms 1.5 s. Host time is negligible: the whole prompt is one command buffer.
- **One generated token at 50,000 tokens, attributed by T7 (measured):** 40.7 ms: projections 26.1, the attention reader 11.0, the vocabulary step 2.9, norms 0.7. The reader takes 1.37 ms per layer where a plain read of the same 204.8 MB takes 0.68 ms. What bounds it, found by removing one half of the kernel at a time: the value half reads at 54% of the bus (its four SIMD groups walk the same 64 value rows serially), the score half at 83%, and the merge adds 0.29 ms (782 chunk records walked serially in 16 threadgroups). A reader at the floor saves about 5.5 ms per sequence and token: about 35 ms for one request and 43 ms for two, against the reference engine's 39.4 and 50.2.
- **Prompt processing with the block attention (T11, measured by its coder and again by the lead):** a prompt of 50,000 IDs to its first token in **49.5 s against 149.1 s** (32,000 IDs: 28.8 s against 66.2 s), the same first token. For the suite's code pair, first tokens at 49.3 s and 98.5 s. **This is 22% under the reference engine's 63 s per prompt** (125.4 s for two). The attention is now about 12.2 s of the 49.5 s; the other 37 s are the stages that do not grow with the context, the projections first.
- **Two sequences in one pass (T10, merged as `320c28acec`; the lead's own run returned the dumps' 512 IDs for both pairs, 58.82 and 60.86 tokens per second in all):** at 3,000 tokens of context 33.46 ms per pass, 1.087 plain steps, 59.66 tokens per second in all against 32.54 one after the other (+83.4%). **At 50,000 tokens, measured: 54.2 ms per pass, 36.91 tokens per second in all** against 24.34 one after the other, and a step of one sequence alone 41.1 ms. Each sequence returns its own greedy tokens, and its state bit for bit. Against the reference engine at 50,000 tokens this is 7% behind in plain generation (54.2 ms against 50.2 ms for two, 41.1 against 39.4 for one): the attention costs LWIE about 10.3 ms per sequence and token there, the reference engine about 8 to 9.4.
- **Prompt processing at 50,000 tokens today, measured by T10:** 150.6 s and 148.4 s per prompt, the second request's first token at 299 s, against 125.4 s for both on the reference engine. Metal allocated: 13.22 GB with two sequences.
- **Generation at 50,000 tokens (predicted):** one pass that advances both sequences in 44 to 55 ms, so 36 to 45 tokens per second in all, with a floor of 41 ms (11.7 GB read per pass: 8.43 GB of weights shared, 1.64 GB of keys and values per sequence).
- **Memory:** about 13.9 GB for the engine, under the machine's wired limit of 19.48 GB.

## In progress

Launched on the night of 2026-12-18. "Worktree" is the directory under `.claude/worktrees/` of the main checkout; "own" is this worktree.

| # | Piece | What done looks like | Worktree | Report in `.build/lwie/reports/` | State at 05:20 |
| --- | --- | --- | --- | --- | --- |
| T8 | The suite of two requests of 50,000 tokens, and its reference | `inference/tests/suite50k/` with the prompts, the runner and the reference engine's figures for every test and setting, kept as the fixed reference | own (committed) | `T8-suite-and-reference.md` | **Done, committed as `2a4a55bb15`** with the reference figures and greedy IDs inside the suite. Three tests in two settings; the fourth case (game plus edit) is defined but was not run |
| T9 | Sampling and the chat format in LWIE | Feature `sampling`: temperature, top-k, top-p, min-p, penalties and seed with llama.cpp's definitions and order; sampling under speculation that returns the tokens of plain sampled generation; the model's chat format with tool declarations | `agent-af9e54243f90dc53c` | `T9-sampling-and-chat-format.md` | **Built and exact on its own base (`94437d4d0e`):** speculation returns the plain sampled IDs (20 runs per case, no failure), greedy settings reproduce the five dumps, the chat text and IDs equal llama.cpp's on 10 requests. With sampling the head still gives 64.7 to 100.9 tokens per second on code and the chat requests at short context. Its tokens differ from llama.cpp's for the same seed by design (different random streams). Now being rebased by its coder onto the two-sequence tree, then sampling for the pair with one seed per request |
| T7 | A capacity of 51,200 positions, where the time goes at long context, and today's reader at the bus rate | The capacity as a run-time setting (merged, `cb2b85fd1e`); prompt processing and one generated token attributed by stage at 50,000 (done, below); now: today's chunked reader restructured to reach the bus floor with its 32-bit arithmetic, behind a switch, with the token gate at 50,000 | `agent-ad36265657a147421` | `T7-prefill-gap.md` | **Attribution done.** Its measuring tools are merged as `c393e0e7bc` (`LWIE_PREFILL_PROFILE`, `LWIE_STEP_PROFILE`). **Second part built, not committed yet: the chunked reader split so that its value half and its merge no longer run serially, with the same 32-bit arithmetic and every output bit-identical to today's.** Per layer at 50,000 positions: 0.819, 1.07, 1.82 and 3.11 ms for 1, 2, 4 and 8 rows (today 1.375, 2.01, 3.25, 5.42). A step at 50,000 tokens: 36.2 ms against 40.7. The code pair: reference IDs returned, 45.4 ms per pass, 44.03 tokens per second in all against 36.82 |
| T10 | Two sequences in one pass | Feature `sequences`: per-sequence workspace and state, a pass that reads the weights once for both, a console mode with two prompts; each sequence returns its own greedy tokens | `agent-a79505c2181e0c71c` | `T10-two-sequences.md` | **Done, merged as `320c28acec`** |
| T13 | Speculation for two sequences | The head per sequence, one lane per sequence in a pass, rollback per lane, rows per lane chosen from cost by context length; every sequence returns its own plain greedy IDs | same coder | `T13-speculation-two-sequences.md` | **Built and exact, merged as `a74200fdd5`, checked by the lead** (51.90 tokens per second in all on the code pair at 50,000, reference IDs returned). Measured by its coder at 50,000 tokens: **49.6 tokens per second in all on the code pair and 41.8 on prose, against the reference engine's 77.4 and 58.8**; at 3,000 tokens 105 to 108 on a code pair. What limits it is the attention reader, which reads the whole cache again for every row of a lane (see "Next", item 6) |
| T15 | Cheaper drafts | A draft vocabulary per request (frequent tokens plus the context's own, about 13,000 rows instead of 131,072), one launch for both sequences' drafts, and the policy's constants from measurement | same coder | `T15-cheaper-drafts.md` | Launched at 04:44 |
| T11 | The prefill's attention as block products | Each chunk of cached keys and values read once per block of queries, on the GPU's matrix hardware, with a run-time switch for the old kernel; time to the first token before and after | `agent-a1ac8581b92612fe8` | `T11-prefill-block-attention.md` | **Built, exact by tokens, merged as `628bfa63ca` and confirmed by the lead's own run** (first tokens at 49.8 s and 98.9 s, all 2 × 1,024 reference IDs). Measured by its coder on the suite's code pair at 50,000 IDs: **first tokens at 49.3 s and 98.5 s, against 149.9 s and 298.4 s before and the reference engine's 68.3 s and 127.6 s; both requests still return the reference engine's 1,024 greedy IDs.** One block of 1,024 queries against 50,000 keys: 69.7 ms against 689.7 ms. On by default for `LWIE_PREFILL=fp16` from 64 visible keys (`LWIE_PREFILL_ATTENTION=auto\|block\|query`); the strict modes keep the old kernels. Its coder is finishing the report |
| T12 | Compression of the cached keys and values | Diego's route: lossless first. How compressible this model's cache is, the best exact scheme with a decoder at the reader's speed, and memory, latency and parity against the baseline; the lossy references as a marked aside | `agent-ade18c8abd64ab501` | `T12-kv-cache-compression.md` | **Done; no route passes.** Figures under "Not pursued". Its dump and trace tools (`e9dd78bcc4`, opt-in features) are merged last, after the pieces that change the same console code |
| T3 | The blocked prefill feeds the prediction head | The prompt's last hidden states handed to the head from the three blocked paths, so that the head needs no catch-up after a prompt | `agent-a9ed5cd86e7b8cd24` | `T3-prefill-feeds-the-head.md` | **Done, merged as `87decd5066`.** The lead's unit suites pass on the combined tree and one-sequence speculation with the head returns the dumps' 512 IDs with the feed on and off. Trunk bit-identical with the feed on and off; the 512 IDs equal on all five dumps in every prefill mode before the rebase, and in the FP16 mode after it. +2.4% to +3.5% generation at 512 tokens where the head drafts; +125 ms to the first token at 3,000 IDs (4.5%), nine tenths of it the completed last layer. **At 50,000 IDs the feed is estimated at 8 to 11 s per prompt with today's prefill attention, so `LWIE_MTP_PREFILL=empty` is the setting there until the block attention lands.** The head's cache is 200 MiB per sequence at a capacity of 51,200 |
| T6 | Probe of the GPU's integer matrix hardware | Operand types and rates of the Metal tensor operations at the engine's shapes, and whether exact wide passes can use them | own (committed) | `T6-gpu-integer-matrix.md` | **Done; the route is closed for the passes the engine makes today.** See "Not pursued" for the figures and for what would reopen it |
| T14 | The generation's attention reader on the GPU's matrix hardware | Each chunk of the cached keys and values as one matrix product for all the rows of a lane, keys in parallel, merged across chunks as today; a run-time switch, applied only where it gains. Target: the bus rate, about 6 ms per sequence and token at 50,000 positions for 1 to 8 rows, against 10 ms for one row and about 40 ms for eight today. The gate is tokens: its operands are 16-bit floats, where today's reader computes in 32-bit floats | `agent-af2174fbf92fedd81` | `T14-matrix-attention-reader.md` | **Kernel built and measured alone by its coder; not merged yet.** Per layer at 50,000 positions: 810, 824, 856 and 1,047 microseconds for 1, 2, 4 and 8 rows, against 1,373, 2,005, 3,240 and 5,402 today (the floor is 680). Its error against Float64 is 1.5e-3 of the largest output (queries rounded to 16-bit floats), against 1.8e-6 today. **In the engine, the suite's code pair at 50,000 tokens without speculation: both requests return the reference engine's 1,024 IDs, 45.1 ms per pass against 54.3, 44.36 tokens per second in all against 36.82** (the reference engine: 39.6). **Speculating for both sequences on top of T13, same binary, reader off against on: 51.79 → 72.44 tokens per second in all, both requests still returning the reference IDs** (the reference engine: 77.4), with the row policy still using the old reader's costs. All five dumps exact with the reader forced on every row. Where it runs, a speculative pass equals plain steps to rounding, no longer bit for bit. Its coder is finishing the commit; T15 then sets the policy's constants for it and measures reader, cheaper drafts and policy together |

Finished and read: `R5-cross-field-ideas.md` (ideas from other fields, ranked) and `R6-four-sequences-design.md` (the design T10 builds).

## Next, in order

1. **Done at 00:00: the capacity is merged** (`cb2b85fd1e`) and T3, T9, T10, T11 and T12 were told to take it in before their final commits; T10, T11 and T12 run at 50,000 positions with it.
2. **Done at 03:16: the suite and the reference are committed** (`2a4a55bb15`).
3. **Merge the pieces.** Merged and checked by the lead so far: the capacity, two sequences in one pass, the prefill feeding the head, the block attention of the prefill, the profiling tools, the suite and the integer probe. Pending: sampling and chat format (being rebased by its coder), speculation for two sequences, the two attention readers, the cache study's tools.
   Earlier note: Two sequences and the prefill feeding the head are merged and checked by the lead (03:00): unit suites pass with the default and the full feature set, and the token checks return the dumps' IDs. Sampling and chat format follow when T9 commits.
4. **Run LWIE on the suite** as the second engine: first as it is (the two requests one after the other), then with two sequences in one pass. Record both next to the reference.
5. **Bring prompt processing to the reference engine's time or less.** T11's block attention first: predicted about 12 s of attention in place of 124 s, so about 49 s per prompt against the reference engine's 63 s. After it the fixed 36.4 s is three quarters of the prompt, and its parts are, in order: the projections (26.9 s, at the hardware's ceiling: only fewer multiply-adds help), the staging of operands (5.0 s: wider blocks would halve it), the recurrent layers' sequential update (2.3 s: a block form of the update is in the research report), the projection once per distinct token (0.2 s). Diego named prompt processing as the place with the most to gain.
6. **Generation at 50,000 tokens.** The bar is 77.4 tokens per second in all on code and 58.8 on prose. LWIE speculating for both sequences reaches 49.6 and 41.8 (T13). **The attention reader is what holds it:** per layer and lane it takes 1.38, 2.00, 3.24 and 5.39 ms for 1, 2, 4 and 8 rows at 50,000 positions, where one plain read of the lane's cache is 0.68 ms; a pass of two lanes takes 54.1 ms with one row each, 66.3 with two and 100.8 with four. With a reader at the floor for any number of rows that last pass is predicted at about 60 ms, and the code pair at about 77 to 80 tokens per second; with the drafts made cheaper as well (T15: the head's 2.4 ms per drafted token is then a fifth of the cycle), above it. **Both readers are built and both pass the token gate; the engine will use each where it gains:** one row goes to T7's split reader (0.82 ms per layer at 50,000 positions, bit-identical to today's, so plain generation keeps its exact results and reaches about 44 tokens per second in all against the reference engine's 39.6); two rows or more go to T14's matrix reader from 2,048 positions (0.82, 0.86 and 1.05 ms for 2, 4 and 8 rows against the split reader's 1.07, 1.82 and 3.11), where a pass equals plain steps to rounding and no longer bit for bit; with the matrix reader switched off, the split reader serves the rows too.
7. **The small gains** below, each measured where it applies and switched on only there.
8. **Close the turn** from 07:45: everything verified committed and pushed, the index for the Judge and this file brought up to date, the twins checked, a summary for Diego with the tools proposed for sharing, and no agent or process left running at 08:30.

## Small gains queued

Each waits for the coders who are changing the same files. Gains are estimates until measured.

| Gain | Estimate | Exact | Where it applies |
| --- | --- | --- | --- |
| Table of the first layer's projection by token: the most frequent tokens precomputed, the request's own tokens added as they appear, a miss computed the normal way (Diego's idea; see the research section below) | 0.6% per token, about 0.2 ms, when every column of the pass hits | Bit-identical | Plain generation and speculation; coverage measured below |
| Draft vocabulary of the 8,192 most frequent IDs plus the tokens of the context, with a fall back to the full step when misses climb | 1.2 ms per drafted token, 6% to 9% per cycle | Yes (it only changes the draft) | Where the head drafts |
| Draft length and width from the head's own confidence | 3% to 8% on prose | Yes | Where the head drafts |
| Two state buffers with deferred replay in place of the snapshot copy | 0.95 ms per pass, 2.5% to 3% | Bit-identical | Every speculative pass |
| Measure, then remove, the gaps between dispatches and the host's round trips | Up to 1 to 1.4 ms per step | Yes | Every step |
| Feed the head with only the last W positions of a long prompt, W chosen from the prompt's length (the feed's cost grows with the prompt, its gain does not) | 0.44 s for 1,024 positions and 1.7 s for 4,096 against 8 to 11 s for all 50,000; gain to be measured | Yes (it only changes the draft) | Long prompts |
| Wide and shallow trees: the head's second choice as a sibling | 5% to 8% on hard prose, nothing on easy text | Yes | Hard text only |
| The draft subset held in a CPU cluster's cache and scored with SME | Up to 0.1 ms per draft | Yes | After the draft vocabulary |

## Research: precomputing what depends only on the token

Diego's line, 2026-12-19: do not store the whole table, store the part that pays, and compute the rest the normal way. Everything here is to be evaluated; only the coverage count is measured.

**The fact it rests on.** The first projection of the first layer (4,096 to 12,288 values, 53.5 MB of weights read per token) is applied to the normalized embedding of the token and to nothing else, so its result is a function of the token ID: 49 KB per token in 32-bit floats, 12.3 GB for the whole vocabulary of 248,320.

**Coverage, measured** (offline count at 00:05; tokens ranked by frequency in two of the suite's prompts, one of code and one of prose, 100,000 IDs with 8,700 distinct tokens; share of the tokens of other texts found in the table):

| Text not used for the ranking | 1,000 tokens (49 MB) | 2,000 (98 MB) | 5,000 (246 MB) | All 8,700 (428 MB) |
| --- | ---: | ---: | ---: | ---: |
| Prompt of code, 50,000 IDs | 65.8% | 71.0% | 79.0% | 82.6% |
| Prompt of prose, 50,000 IDs | 72.4% | 80.6% | 89.6% | 94.6% |
| Generated code (five outputs of 512 to 1,024 tokens) | 57% to 83% | 67% to 84% | 72% to 86% | 80% to 87% |
| Generated prose (two outputs of 512 tokens) | 67% to 80% | 78% to 91% | 92% to 95% | 99% to 99.6% |

A prompt of 50,000 IDs holds only 4,400 to 5,000 distinct tokens. A ranking beyond 8,700 tokens needs a larger corpus.

**What bounds the gain.** A hit saves the read of 53.5 MB out of 8.43 GB, 0.6% of a plain step. A pass over several positions (speculation, two sequences) reads the matrix once for all its columns, so the read is saved only when every column hits; a partial hit saves that column's arithmetic. Coverage therefore matters more as passes widen: at 90% per column, eight columns all hit 43% of the time.

**Variants to evaluate**, all exact, each falling back to the normal computation on a miss:

1. **A fixed table of the N most frequent tokens,** built when the model loads or stored beside the weights, shared by all requests. N comes from the coverage curve and from what is left of the memory margin (1,000 tokens are 49 MB; the whole extra GiB would hold 20,000).
2. **The request's own tokens added as they appear.** It picks up what a fixed table cannot know: the identifiers and names of this request. The two combine.
3. **In the prefill, this projection once per distinct token, not once per position:** about ten times fewer columns for that one projection at 50,000 tokens, with no table kept.
4. **The precomputed values kept in the token's embedding record** (Diego): one lookup that returns the embedding, its first-layer norm and the projection. Evaluate what the engine spends today on the lookup, the dequantization and the first norm; expected small.
5. **The same question for the prediction head:** whether any of its projections applies to the token's embedding alone.
6. **The other end, the vocabulary step:** 1.08 GB of the 8.43 GB read per token. The engine already bounds every row from its high bits and reads the low bits only for rows that can still reach the top (`vocab-prune`). To evaluate: bounds precomputed per block of rows so that whole blocks are skipped; scoring the frequent tokens and the context's tokens first to set the threshold early; and what sampling with top-k 20 needs from it.

**First measurements when a coder is free:** the GPU time of that projection alone by number of columns (the 0.6% is arithmetic on bytes, not a timing); the coverage curve with a ranking from a larger corpus; the hit rate per pass, not per token, on the suite's outputs.

## Research: a request that continues an earlier one

Not measured, and outside what the suite measures today (every test processes its prompts from nothing). In a coding session, each request repeats most of the previous one's context. The cached keys and values are indexed by position, so a shared prefix costs nothing to keep; the recurrent layers' state is not, so it needs checkpoints taken while the prompt is processed (about 50 MB per sequence and checkpoint). To evaluate: how far apart to place the checkpoints, what the reference engine does for this model, and whether Diego wants a test for it. In the suite as built, the code contexts of the `coding-new` and `trite` tests are the same text with a different request at the end.

## To measure before building

- **The tail of the attention at 50,000 tokens.** Dump the scores and count, per key/value head, the positions that fall below the maximum minus 27.4 nats, where skipping changes nothing beyond rounding. It decides three ideas: reading values only where the weight matters, keys stored as a high and a low byte plane with a bound from the high plane, and skipping whole pages with per-page bounds. The study expects little on this model (normalized queries and keys bound the scores, and the output gate flattens the softmax): a measurement of two to three hours.
- **Whether the two requests of a test share a prefix.** If they do, one prefill and one shared read of the common part serve both.
- **The exponents of the cached keys.** Part of T12.

## Not pursued

- **The whole table of the first layer's projections:** 12.3 GB. Its per-request form is queued above.
- **Lossless coding of the weights:** at most 4.1%, measured.
- **CPU cores sharing the weight read with the GPU:** measured, no spare bus. The cores remain free for work that fits their caches: the draft subset, the proposers, tree siblings.
- **Exact wide passes on the GPU's integer matrix hardware, for passes of up to 8 positions** (T6, measured). The integer products themselves are nearly free: 64 columns of 8-bit by 8-bit products cost 0.252 ms per matrix against 0.184 ms for reading it once, 12.8 × 10^12 multiply-adds per second against the float kernel's 1.6. Four 8-bit limbs per activation give the error size of today's 32-bit sum. What closes it is Q8_0's scale every 32 weights: it forces a float step per block, row and column that, in the one form tried, costs more than the products (0.22 ms at 32 columns, 0.60 ms at 64). With it a pass of 8 positions costs 2.5 single steps against today's 1.4 to 1.6, and a plain step 1.5. Even with that step free, 8 positions would cost 1.29 steps, so there is little to win at the widths used now. **It reopens with passes of 16 positions or more** (four requests at once, which Diego named as a later topic) **and a cheaper form of the scale step:** there the products would cost about 1.4 steps against 2.7 to 3.
- **A faster arithmetic for the prefill's projections** (T6, measured). The 16-bit float route already runs at the matrix hardware's ceiling, about 12.5 × 10^12 multiply-adds per second at 256 columns; `half × int8` reaches the same ceiling and still needs the scale step. So the projections of a prompt of 50,000 tokens take at least about 31 s on this GPU whatever the operand type, and further gains in prompt processing must come from doing fewer multiply-adds or from the stages around them (the staging of operands, 5 s; the attention).
- **Lossless compression of the cached keys and values** (T12, measured on the engine's own cache after two prompts of 50,000 IDs, 409.6 million values each of K and V per text). The 16-bit values carry 13.64 bits of entropy (keys) and 13.66 (values): the sign and the significand are random, the low byte carries 7.998 of its 8 bits, neighbouring positions share nothing, and only the exponent has slack (5 bits stored, 2.7 carried). No coder beats 1.18 to 1.20 times; the best scheme a GPU thread can expand is 1.12 times, keys and values alike, so the asymmetry the lossy works use is worth nothing here. The published 1.3 to 1.4 times (KVSeal and later codecs) are for BF16, whose exponent field is 8 bits. A prototype read inside the chunked reader was bit-exact and **50% slower** (2,048 against 1,363 microseconds per layer at 50,000 positions), because 62% of the reader's time does not depend on bytes. It would save 340 MiB for two sequences and cost about 5.5 ms per sequence and token. **It reopens only as memory relief,** or if the reader becomes bound by bytes.
- **Reading only the positions that can matter** (T12, measured on 64 traced query rows per text at about 50,000 positions). Under 0.05% of positions lie 27.4 nats below the row's maximum for all four query heads of their key/value head, so nothing can be skipped exactly; bounds from the keys' high bytes and page boxes certify 0.0%. The tail only opens at thresholds that are not exact: 1% to 1.5% of positions at 20 nats, 9% to 17% at 16, 42% to 68% at 12. The normalized queries and keys keep every score within 20 to 27 nats of the maximum, as the research report expected.
- **Lossy compression of the cache** (T12, measured for information; outside the quality rule). On five texts of 512 greedy tokens: KIVI at 2 bits changed 4 of them (from token 6), KIVI at 4 bits 2 (from token 115), a KVQuant-like scheme at 3 bits 3 (from token 29) and at 4 bits 3 (from token 208). They would store 3 to 5.3 bits per value.

## Checks the lead runs himself

- **Done (02:58):** unit suites on the merged tree, default and full feature sets; the two-sequence pass and one-sequence speculation with the head return the dumps' 512 IDs.
- **Done (03:19): at 50,000 tokens LWIE returns exactly the reference engine's tokens.** The suite's two code prompts in the chat format, as a pair, 1,024 tokens each: all 2 × 1,024 greedy IDs equal to llama.cpp's. Measured in the same run: first tokens at 149.9 s and 298.4 s (the prompts are processed one after the other), 54.3 ms per pass, 36.82 tokens per second in all, 13.22 GB of Metal memory. The coders had compared LWIE with LWIE; this is the contest's criterion.
- **Done (03:43): the prose pair. One request equal over its 1,024 IDs; the other departs from the reference engine's plain output at token 570, exactly where the reference engine departs from itself.** LWIE's 1,024 IDs for that request are identical to the output of llama.cpp's own speculative run on its server, which differs from llama.cpp's plain run from the same token (a near tie between two continuations of the model's reasoning). So on that request LWIE reproduces one of the reference engine's two outputs and not the one chosen as the exactness reference. This is reported as it is; how such a token counts is Diego's to rule (open point 5).
- **Done (04:03): the license pair.** All 2 × 1,024 IDs equal to the reference engine's. So of the six requests of the three tests, five return the reference engine's plain tokens over all 1,024 and one departs at token 570 as described above. Each of the three runs gave the same timing: first tokens at about 149.5 s and 298 s, 36.8 tokens per second in all.
- **Done (04:26): the departing request alone with the engine's other attention reader.** It chooses the same token at position 570 as the chunked reader, so inside LWIE the choice does not depend on the reader; the tie is shown only by the reference engine's two runs. 
- **Done (04:55): the margin in the reference engine.** At that position the reference engine's own logits for the two tokens are 22.262608 and 22.261913 when the request is generated together with the other, **a margin of 0.0007 of a logit** (0.0008 when generated alone): under 0.1% in probability. At the ten neighbouring positions the margin between first and second is at least 0.13, about 190 times larger, and generating the other request alongside moves these logits by up to 0.0001. So the departure falls on a tie that any change in the order of the arithmetic can flip, the reference engine's own speculative pass included. The suite can print such margins (`runner.py generate --watch`).
- **Done (04:34): the tree with the block attention of the prefill.** Unit suites pass (77 with the default features, 128 with the full set and `sequences`). The suite's code pair at 50,000 IDs: **first tokens at 49.8 s and 98.9 s** (149.9 s and 298.4 s before; the reference engine 68.3 s and 127.6 s on its server, about 126 s for both in one stream), all 2 × 1,024 IDs equal to the reference engine's, 36.84 tokens per second in all.
- **Done (04:49): the prose and license pairs with the block attention.** Every request returns the same 1,024 IDs as before the change (so the license pair equals the reference, and the prose pair is as described above); first tokens at 50.7 s and 99.9 s (prose; the reference engine 67.9 s and 127.2 s) and 49.9 s and 99.2 s (license). On all three tests LWIE now reaches each first token in about 78% of the reference engine's time.
- **Done (05:06): the tree with speculation for two sequences.** Unit suites pass (77 with the default features, 131 with the full set). A pair of dumps speculating returns both dumps' 512 IDs, with the head (98.24 tokens per second in all) and with the lookup alone (86.20). **The suite's code pair at 50,000 tokens speculating with the head: both requests return the reference engine's 1,024 IDs; 51.90 tokens per second in all** (36.84 plain; the reference engine 39.6 plain and 77.4 with its head), the head's drafts accepted 79% and 81%, first tokens at 49.5 s and 98.7 s. Scripts and logs: `.build/lwie/verify/`.

## Open points for Diego

1. **The memory margin at 50,000 tokens.** The rule of 10% more memory cannot hold when the cache alone is 1.6 GB per request. Working default: compare with llama.cpp on the same test and keep LWIE's extra within 1 GiB.
2. **The price of a foul.** "A whole round": recorded as one turn (8 points); it could mean two turns.
3. **The lazy catch-up commit** made during the exceptional allowance of the first stretch: whether it counts.
4. **Four requests at once** was mentioned as a later topic; the tests use two.
5. **A token on which the reference engine disagrees with itself.** In the prose test the reference engine's plain run and its own speculative run choose different tokens at token 570 of one request, and LWIE chooses the speculative run's. Proposed rule: an engine is exact at a position when its token equals the reference engine's token in any of its own configurations on the same prefix, and the two engines' scores for the tied tokens are reported. Measured since: in the reference engine itself the two tokens are 0.0007 of a logit apart at that position, against 0.13 or more at the neighbouring positions. Until Diego rules, the roadmap and the index for the Judge report the departure.

## Proposed for sharing at the closing talk

The suite of two requests with its fixed reference, the microbenchmark probes of the bus and the caches, the weight entropy script, and the probe of the integer matrix hardware.
