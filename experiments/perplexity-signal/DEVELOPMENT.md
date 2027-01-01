# Developing the perplexity-signal experiment

How the tasks, the launcher, the recorder, the analysis, the outcome scripts, and the quantization script are built and tested. What the launcher and the recorder do and write is in [README.md](README.md), what a task is in [its own](tasks/README.md), what the analysis does in [its own](analysis/README.md), what the outcome scripts answer in [its own](outcomes/README.md), and what the quantization script writes in [its own](quantization/README.md); how a change and its pull request are made is in the root [DEVELOPMENT.md](../../DEVELOPMENT.md).

## Rules

- Node's built-in modules only, on Node 22 and 24: the recorder runs without LittleWhale's setup.
- Write the bytes to disk before reading them. Everything derived is read back from the recorded bytes, so a mistake in the parser is mended without a new run.
- Hide no failure: a check that does not hold, a parser that throws, and a reply that breaks off are all in `meta.json`.
- LittleWhale does not know the recorder, and neither the recorder nor the launcher imports anything of LittleWhale: the launcher drives it over its HTTP API. Only `chains.e2e.mjs` imports its scripted model server.
- The prompts of `tasks/` are fixed: a test holds the digest of each, and a changed prompt is a new task ([tasks/README.md](tasks/README.md)).
- The launcher loses no run: each is on disk before the next one starts, and nothing it started is left running, however it ends.
- The analysis carries out a procedure that was fixed before any run existed: the five looks, their signals and controls, and the thresholds of the verdict are not parameters. The looks at whole runs, L6 to L8, and at the first call, L9 to L11, were fixed after the pilot, each before any value of what it compares was read, and are bound in the same way. So are the looks at the line of the fault, T1 and T2, which were fixed after the first 249 runs were explored and are judged on later runs alone. A detail the procedure left open is a named parameter with a default, written into every output, and changed only before the values are opened.
- The analysis of Pong does not move: a change for the other tasks leaves every output for Pong the same, byte for byte, which is shown on the same inputs with the code before and after. In `analysis/languages.mjs` the entry `html` is Pong's and is bound in the same way.
- A statistic is tested against values worked out by hand, and the looks on synthetic recordings with an effect, with none, and with too few events.
- Pong's outcome script alone needs a browser. It takes the folder of `playwright-core` and the Chrome program as arguments, so the repository gains no package. `outcomes/check-game.mjs` is frozen: its digest is in [its README](outcomes/README.md) and a test holds it, and a change to how a game is judged is a new version with a new digest, never an edit made while a batch is being decided.
- The check of the other tasks, `outcomes/check-task.mjs`, runs programs that a model wrote: always in a temporary copy, with a time limit and a process group that is ended, and with its arguments as a list, never as a shell line.
- The hidden programs of a check stay hidden: nothing of them goes into a prompt. What they test is proved by a test, not asserted: `outcomes/zib/usual.py` puts the usual convention in the place of each invented rule of Zib and shows that a program depends on the rules it is tagged with and on no other.
- Two files of Python belong to the check of `zib`, the reference interpreter and `usual.py`; they need the standard library alone.
- The quantization script is Python, since the library that reads every quantization of a GGUF file is. It needs `gguf` and `numpy` from the machine it runs on, and the repository gains no package. It never changes a file it reads: the output is a copy, and a record beside it says where its values came from.

## The recorder's files

| File | Job |
|---|---|
| `proxy.mjs` | The HTTP side: runs, chat exchanges, every other request, and the command. |
| `replay.mjs` | The replay and its command. |
| `run-folder.mjs` | The files of a run and their order of writing. |
| `request.mjs` | The fields added to a request, the body of a replay, and what the index says of a request. |
| `parse.mjs` | Pure functions from a recorded reply to the derived lines and the checks. |
| `strip.mjs` | The reply as the client is given it. |
| `sse.mjs` | Splitting a byte stream into server-sent events. |
| `upstream.mjs` | Sending one request to LWIE. |
| `fake-upstream.mjs` | The server the tests start in LWIE's place, with the reply shapes of its API. |

## The launcher's files

| File | Job |
|---|---|
| `launch.mjs` | The options, the command, and its signals. |
| `batch.mjs` | The batch: manifest, probe, runs one after another, replay. |
| `littlewhale.mjs` | LittleWhale's web server and the calls of its API. |
| `agents.mjs` | Which agent made each request, told by its system prompt. |
| `lwie.mjs` | What LWIE lists, and the commands that start and stop it. |
| `processes.mjs` | Starting and stopping programs with all they started. |
| `versions.mjs` | The programs and the computer, for the manifest. |
| `dry-model.mjs` | The model of a dry run. |
| `stand-in.mjs` | The server the tests start in LittleWhale's place. |

## The files of the check of a task

| File | Job |
|---|---|
| `outcomes/check-task.mjs` | The command: the runs of a batch, the check of each one's task, the outcome lines. |
| `outcomes/programs.mjs` | Running a program with a limit, the temporary copy, whether a tool is there, comparing outputs. |
| `outcomes/obvious.mjs` | How each language is built and run, and what the obvious programs print. |
| `outcomes/zib/` | `check.mjs`; the hidden programs in `programs/` with their expected outputs, and their rules in `programs.json`; `reference.py`, written from the prompt alone; `usual.py`. |
| `outcomes/bqueue/` | `check.mjs`, which also reads the compiler's errors and the sanitizer's reports; `test_bqueue.cpp`, the hidden cases. |
| `outcomes/testing/` | The right queue that the tests break. |

A new hidden program of Zib is `programs/<name>.zib` with a line in `programs.json`; `python3 -B reference.py <program>` gives its `.out`, which is then checked by hand against the prompt.

## Tests

```sh
node --test "experiments/perplexity-signal/{tasks,launcher,recorder,analysis,outcomes}/*.test.mjs"
LWIE_CHECKOUT=../lwie node --test experiments/perplexity-signal/launcher/chains.e2e.mjs
PLAYWRIGHT_CORE=<folder of playwright-core> CHROME=<Chrome program> node --test experiments/perplexity-signal/outcomes/check-game.test.mjs
(cd experiments/perplexity-signal/quantization && python3 -m unittest requantize_test.py)
```

The first need no model, no network, and no setup, and take about a minute: the broken queues have to run into their limits. A test that needs a compiler, a language's tool or the thread sanitizer is skipped where it is missing. `npm test` runs neither. A change to a field LWIE returns changes `fake-upstream.mjs` first.

The second are the chains: the launcher with the real LittleWhale and its scripted model server, and with the real LittleWhale and LWIE's own daemon on its test module. They need LittleWhale's Node and setup, and for LWIE a checkout with token scores built by `cargo build --workspace`; without `LWIE_CHECKOUT` those two are skipped. Chain A holds the exact fields LittleWhale sends, strict tools among them, so it fails when an update of LittleWhale changes them.

The third plays two small games in a headless browser with the outcome script, in about two minutes; without the two variables it tests the script's digest alone.

The fourth writes small GGUF files and stores one in the form of another, in under a second; it needs Python with `gguf` and `numpy`.
