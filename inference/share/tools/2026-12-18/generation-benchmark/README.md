# Generation benchmark against llama.cpp

**What it measures.** Greedy generation speed of LWIE and of stock llama.cpp on identical token IDs: tokens per second after the first generated token, and time to the first token, reported separately. One fresh process per run, order alternated, no chat template, 100 generated tokens. It also checks that LWIE returns llama.cpp's token IDs, and measures its own noise with A/A pairs.

**Files.** `benchmark_generation.py` (the runner), `test_benchmark_generation.py` (its unit tests), `llama_generation_probe.cpp` (a small program that feeds token IDs to llama.cpp with its library defaults, because llama.cpp has no command that takes IDs).

**How to use it.**

1. Copy the three files into `inference/tests/`. The runner imports `exclusive_run` and `verify_idle` from `benchmark_prefill.py`, which is already there.
2. Build llama.cpp at the tag you compare with, then compile the probe against its headers and libraries.
3. Build `lwie` with the features under test, then run the steps in order, each writing into `--out`: `prepare` (tokenizes the cases), `modes` (which prefill modes return llama.cpp's IDs), `noise` (A/A pairs), `compare` (LWIE and llama.cpp pairs). `python3 benchmark_generation.py --help` lists the arguments.
4. `python3 -m unittest discover -s inference/tests -p 'test_benchmark_*.py'` runs the unit tests.

**Read the figures with care.**

- llama.cpp runs with its library defaults: full Metal offload and its default K/V precision.
- The two engines' clocks are their own. LWIE's rate leaves out its first generated token; check what the other side's clock counts before comparing margins of a few percent.
- The Don Quixote case uses the first 3,000 IDs of the fixture shared beside this tool.
- Measured noise on the M5 Pro, twice the median absolute A/A difference: 0.15% to 0.31% of the rate, and about 5% of the time to the first token.

There is no guarantee that it runs unchanged on another branch.
