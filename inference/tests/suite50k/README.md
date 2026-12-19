# Two requests of 50,000 tokens

This suite measures an engine the way the contest's rule asks: two requests at the same time, each with a prompt of exactly 50,000 token IDs in the model's own chat format, each generating 1,024 tokens. Its first results, from stock llama.cpp b13368, are the fixed reference for every later comparison; they live in `.build/lwie/suite50k/full/reference.json`, outside the repository.

## The tests

- **Contexts.** `code-a` and `code-b` are top-level Python files of the standard library that ships with the Command Line Tools, in sorted order (`code-a` from the start of the list, `code-b` from its middle, no file in common), each introduced by a line `# File: <name>`. `prose-a` and `prose-b` are Don Quixote in Spanish (Project Gutenberg ebook 2000), from the first chapter of the First Part and of the Second Part.
- **Requests,** appended after the context in the same user message: `new` asks for an original arcade platform game as one HTML file; `edit` names a function of at least 60 lines in the first 60% of the context and asks for it again with one parameter renamed; `license` asks for the GNU GPL version 3 as `LICENSE.md`; `summary` asks, in Spanish, for a detailed summary in Spanish. `new`, `edit` and `license` define one tool, `write_file(path, content)`, through the chat template, and ask the model to write the file by calling it; `summary` has no tool. The suite does not run the call: it measures the tokens.
- **Cases,** in the order they are run: `coding-new` (`code-a` and `code-b`, both `new`), `prose` (both `summary`), `trite` (`code-a` and `code-b`, both `license`), `coding` (`code-a` with `new`, `code-b` with `edit`; defined, not in the first reference).
- **Settings:** `greedy` (temperature 0, the setting in which two engines must give the same tokens) and `recommended` (temperature 0.6, top-p 0.95, top-k 20, min-p 0, no penalties, the model card's values for coding with thinking, with a fixed seed). Thinking stays at the template's default, on.

The prompt is the template's rendering of one user message, tokenized the way llama-server does: template text with special tokens parsed, the user's text without. The context is cut at a token boundary, at the largest length that makes the whole prompt 50,000 IDs.

## What is measured

- **Processing:** wall time from the first prompt batch until both requests have their first token, both prompts processed together; then each prompt alone.
- **Generation,** from the processed state kept on disk: 1,024 tokens per request, both together and each alone, three repetitions in rotated order. The rate over the first K tokens (128, 512, 1,024) counts the K − 1 tokens after the first one, over the wall time from the moment the first tokens are known to the sampling of token K; prompt processing and the first token are out. Aggregate = both requests' tokens over the same time.
- **Outputs:** the token IDs and text of each request, where an end-of-turn token appears, where the output starts repeating one block to its end, whether it holds a tool call.
- **Memory:** the buffers the engine reports for weights, K/V, recurrent state and compute.

## Files

- [suite.py](suite.py): contexts, requests, cases, settings, and the model-free logic (the cut, the choice of the edited function, rates, loop detection, log parsing).
- [runner.py](runner.py): the steps `prompts`, `prefill`, `generate`, `server` and `summarize`. Each run that loads the model holds `.build/lwie/machine.lock` for that run only and first checks AC power and that no other inference process is alive. The engine sits behind `ENGINES`: another engine is added as a class with `prefill` and `generate` that read the same config and write the same result JSON.
- [suite_probe.cpp](suite_probe.cpp): the llama.cpp driver: the chat template and tokenizer (`chat`), two sequences in one context processed in shared batches (`prefill`), and generation of one token per live sequence per step from the kept state (`generate`).
- [server_run.py](server_run.py): one llama-server run with two slots, both requests streamed at once, for the engine's speculation, which only its server offers for parallel requests.
- [test_suite.py](test_suite.py): unit tests, run with `python3 -B -m unittest test_suite` from this folder.

## The fixed reference

[`reference/reference.json`](reference/reference.json) holds the reference engine's figures of 2026-12-19 for the three tests in both settings, as `runner.py summarize` wrote them, with this machine's paths reduced to file names. [`reference/greedy-ids.json`](reference/greedy-ids.json) holds its plain greedy token IDs, 1,024 per request, with the SHA-1 of each prompt's ID file: an engine is exact under the contest's rule when it returns those IDs for those prompts. Later comparisons use these files; rerun the reference only to add a case. One reference token is a tie: at index 570 of `prose` request B the reference engine's own logits for 39277 (its choice) and 2640 differ by 0.0007, against 0.13 or more at every neighbouring index, so an engine that returns 2640 there departs on a coin toss and not on an error. The reference engine's own speculative server returns 2640 at that index; `runner.py generate --watch` prints the top logits at chosen indices to check such a case.

## Matched plain greedy comparisons

[The matched runner](matched_run.py) measures the full request pair in one process per repetition. It alternates which engine runs first, acquires the machine lock for each job and records both ID streams, clock timestamps, memory diagnostics, build labels, variant settings and the exact invocations. It hashes the model, executable and token-file inputs and checks that they remain unchanged. It writes the report inputs after completing every requested case. The fixed reference stays as originally recorded.

Both engines use the same rendered prompt ID files, the original OmniCoder-9B Q8_0 and a 51,200-position capacity per request. Each emits exactly 1,024 IDs, including any EOS. The harness disables speculation and uses the existing paired decode path. Stock interleaves prompt batches while LWIE processes the prompts in sequence. Both advance the two requests together after prefill.

- The engine clock starts with both requests ready, after loading, a warm-up with the same two IDs and a reset. It ends on the last emitted token. Load, output serialization and disk state are outside that interval.
- Per-request prompt time runs from the beginning of that request's prompt processing to the first ID. Stock also records when its final logits became available. LWIE returns the first ID directly from its fused prompt path. Keep these local durations and rates in the raw diagnostics. Both tables omit them when the requests overlap on one run and execute serially on another, or the serial order changes. Pair prompt time is the shared start-to-ready span. Time to first token uses the pair's common start and includes waiting before prefill.
- Each request's post-first-token wall time includes waiting for the other request's prompt if its first ID arrived earlier. An additional per-request rate uses the shared generation start. The aggregate divides the tokens after both first IDs by the time from the later first ID to the last output.
- The raw evidence includes system memory pressure before and after each run, Darwin peak RSS and footprint across the process lifetime, and the engine-reported allocation where available. Mapped resources and shared GPU buffers can be accounted differently. Label figures with the counter and accounting scope.

Build the stock C++ driver with the command under [Running it](#running-it), using a separate output executable for matched runs. Build the LWIE driver and run the first case from the repository root.

```sh
LOCK="$PWD/.build/lwie/machine.lock"
lockf -k "$LOCK" cargo build --manifest-path inference/Cargo.toml --release \
  --bin lwie-suite --target-dir .build/lwie/matched-target \
  --features sequences,prefill-fp16,kv-shared,recurrent-gates-fused,attention-matrix
python3 -B inference/tests/suite50k/matched_run.py --case coding-new \
  --stock .build/lwie/suite50k/bin/suite-probe --stock-build 'llama.cpp b13368, Release Metal, probe -O2' \
  --lwie .build/lwie/matched-target/release/lwie-suite --lwie-build '<revision and Cargo features>' \
  --model /path/to/omnicoder-9b-q8_0.gguf --out .build/lwie/matched-coding
```

[The report generator](matched.py) reads a JSON manifest with a `snapshot` list of `{stock, lwie, plan}` and a `history` list of `{stock, starting, plan, variants}`. The file names refer to the runner's combined `llama.json` and `lwie.json` under the case directory. A variant is `{result, date, experiment, decision}`, with `result` pointing to its own `lwie.json`. List variants in nondecreasing ISO date order. Use `retained` for integrated variants, `measured` for verified comparisons that remain unretained, and `regression` to show only reliably worse metrics from the variant. Compute the plan before measuring. Set `repetitions` and `expected_effect`, a map from the report's metric keys to absolute effects in each metric's unit. Generate the compact tables, exact eligible values and separate exclusion audit from the repository root.

```sh
python3 -B inference/tests/suite50k/matched.py manifest.json \
  --audit excluded.json --data eligible.json > report.md
```

The Markdown caption reports the workload, repetition count, mode and identity check. A downward arrow favors a lower value. An upward arrow favors a higher one. The history shows change from the previous retained measurement, cumulative change since the first LWIE build and the gap to the fixed stock measurement side by side. Evidence links refer to the full input records. A table appears only when it has eligible metrics. The JSON retains unrounded values, counts, units, noise and the workload metadata.

Both tables require complete matching conditions, including the full requested test set and stock batching, equal repetition counts of at least three, and exact token identity on both requests across every repetition. Even an adjudicated reference tie excludes the comparison if the observed IDs differ. An eligible metric must have maximum deviation from the median (within either engine and between paired differences) at most one fifth of the planned effect and of any nonzero observed effect. Missing or excluded comparisons leave no rows. Only an eligible improvement marked retained moves that metric's historical baseline. The history calculates cumulative change directly from starting LWIE and uses the stock capture named in the manifest for the fixed comparator.

## Running it

From the repository root, with llama.cpp b13368 built in `.build/lwie/llama.cpp/build`:

```sh
L=.build/lwie/llama.cpp
lockf -k .build/lwie/machine.lock clang++ -O2 -std=c++17 -Wno-deprecated-declarations \
  -I $L/include -I $L/ggml/include -I $L/common -I $L/vendor inference/tests/suite50k/suite_probe.cpp \
  -L $L/build/bin -lllama -lllama-common -lggml -lggml-base -Wl,-rpath,$PWD/$L/build/bin \
  -o .build/lwie/suite50k/bin/suite-probe
curl -sL -o .build/lwie/suite50k/sources/pg2000.txt https://www.gutenberg.org/cache/epub/2000/pg2000.txt
cd inference/tests/suite50k
python3 -B runner.py prompts --scale full          # or --scale small for 2,000-ID prompts
python3 -B runner.py prefill --case coding-new --phases pair --keep-state --tag pair1
python3 -B runner.py prefill --case coding-new --phases alone-a,alone-b --tag alone
python3 -B runner.py generate --case coding-new --setting greedy
python3 -B runner.py generate --case coding-new --setting recommended
python3 -B runner.py server --case coding-new --setting greedy --tag plain --
python3 -B runner.py server --case coding-new --setting greedy --tag mtp3 -- --spec-type draft-mtp --spec-draft-n-max 3
python3 -B runner.py summarize
```

The server runs use `.build/lwie/models/omnicoder-mtp.gguf`, the model file with the multi-token-prediction head grafted in (its original tensors are byte-identical). The case `coding` is defined but was not run for the reference of 2026-12-19.
