# Build the two-request, 50,000-token suite and its llama.cpp reference

The contest's rule changed on 2026-12-18: every test runs two requests at once, each with 50,000 tokens of context, and the set of tests is run once on the reference engine and kept as the fixed reference. The [suite](../../inference/tests/suite50k/README.md) built for it lives in `inference/tests/suite50k/`; its results stay outside the repository, in `.build/lwie/suite50k/full/reference.json`.

## The set of tests

- Four contexts: two runs of Python standard-library files (`code-a` from the start of the sorted list, `code-b` from its middle) and two passages of Don Quixote in Spanish (Project Gutenberg ebook 2000, from the first chapter of each Part).
- Requests appended to the context in one user message, rendered with the GGUF's own chat template and tokenized as llama-server does: a new arcade platform game as one HTML file, the GNU GPL version 3 as `LICENSE.md`, a 107-line function of `ntpath.py` (`expandvars`) again with one parameter renamed, and a detailed summary in Spanish. The three that ask for a file define one tool, `write_file(path, content)`, and ask the model to call it. Each prompt is cut at a token boundary to exactly 50,000 IDs.
- Four cases: `coding-new` (two games), `prose` (two summaries), `trite` (two licenses), `coding` (a game and the edit). The first three form the reference; `coding` was left out for machine time.
- Two settings: greedy, and the model card's recommendation for coding with thinking (temperature 0.6, top-p 0.95, top-k 20, min-p 0, no penalties) with a fixed seed. The template's default turns thinking on, and the reasoning tokens count as generated tokens.

## How it runs

A [driver](../../inference/tests/suite50k/suite_probe.cpp) against llama.cpp b13368's libraries processes both prompts in shared batches of one context with two sequences, keeps the processed state on disk, and generates 1,024 tokens per request from it, both together and each alone, three repetitions in rotated order. A rate over the first K tokens counts the K − 1 tokens after the first, from the moment the first tokens are known; prompt processing is outside it. The engine's speculation for parallel requests exists only in its server, so a [server run](../../inference/tests/suite50k/server_run.py) streams both requests to `llama-server -np 2`, with and without `--spec-type draft-mtp`. The [runner](../../inference/tests/suite50k/runner.py) takes the machine lock for each run alone and keeps the engine behind one interface, so LWIE is added later with the same cases and result format. [Unit tests](../../inference/tests/suite50k/test_suite.py) cover the cut, the choice of the edited function, rates, loop detection and parsing.

## Reference

Stock llama.cpp b13368, OmniCoder-9B Q8_0, full Metal offload, F16 K/V, automatic Flash Attention, `n_batch` 2,048, `n_ubatch` 512, two sequences of 51,200 cells. Generation rates count the 1,023 tokens after each request's first one; "server" is `llama-server -np 2` measured while both requests generate. Medians of three repetitions, except `trite` (one).

| Test, setting | Both prompts processed | Together: per request / aggregate | Alone | Server with `draft-mtp` (n-max 3): aggregate, acceptance |
| --- | ---: | ---: | ---: | ---: |
| `coding-new`, greedy | 125.8 s | 19.81 / 39.61 tok/s | 25.33, 25.34 | 77.39, 88% |
| `coding-new`, recommended | same | 19.79 / 39.59 | 25.38, 25.23 | 72.89, 81% |
| `prose`, greedy | 130.4 s | 19.79 / 39.57 | 25.59, 25.15 | 58.76, 53% to 66% |
| `prose`, recommended | same | 20.10 / 40.20 | 25.61, 25.60 | 53.30, 48% to 54% |
| `trite`, greedy | 126.7 s | 19.76 / 39.52 | 25.59, 25.54 | 63.22, 64% to 69% |
| `trite`, recommended | same | 19.81 / 39.62 | 24.84, 24.22 | not run |

- Processing two prompts together took as long as processing them one after the other (about 63 s each, ~790 tok/s); interleaved and server order were within 0.7%, and `n_ubatch` 1,024 or 2,048 was 3% to 4% slower than 512.
- The server without the head gave 39.86 to 39.90 aggregate and the same greedy tokens as the driver. With the head its first tokens came about 10% later (75 s and 141 s against 68 s and 128 s).
- The head's speculative greedy output departed from the plain one at token 570 of one summary, so the plain greedy tokens are the exactness reference.
- Sampling with the recommended settings cost 0.06 to 0.10 ms per token.
- Memory: weights 9,075.67 MiB (1,030.62 of them CPU-mapped token embeddings), K/V 3,200 MiB, recurrent state 100.5 MiB, compute 649 MiB.
- Outputs: the games are a short thinking block, then a well-formed `write_file` call with raw HTML; the summaries are still English reasoning (a chapter-by-chapter outline) at token 1,024, with no loop in either setting; the licenses are the real GPL v3 text, verbatim apart from layout. Nothing looped or ended within 1,024 tokens.
