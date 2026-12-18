# Generation rate at several output lengths

**What it measures.** Tokens per second of the LWIE console at several output lengths, one fresh process per run, with the generated IDs checked against a greedy dump. A rate measured at one length does not always hold at another, for example as the context grows.

**File.** `generation_rate_at_lengths.py`.

**How to use it.** Give it the console binary, the model, a folder of dumps (the greedy dumps shared beside this tool have the right shape) and an output folder:

```sh
python3 generation_rate_at_lengths.py --lwie inference/target/release/lwie --model MODEL.gguf \
    --dumps inference/share/tools/2026-12-18/greedy-dumps --out OUT --lengths 100,300,512 --runs 3
```

Engine options are read from the environment the script is started with. `--lock FILE` runs each process under `lockf -k FILE`.

**Read the figures with care.** The rate leaves out the first generated token, because the console's clock for that token includes the prompt. Another engine's clock may count differently.

This version was written for sharing and was checked only on its parsing, not by a full run on the other branch.
