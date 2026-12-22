# Developing the Web interface

How to work on the code under `web/`: running it while you change it, its tests, and the steps some changes need. How a change is made and published, with its pull request, is in the root [DEVELOPMENT.md](../DEVELOPMENT.md); how the user guide is kept current is in [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md). What the Web interface is and how it is built is in [README.md](README.md).

## Running it

The runtime needs DeepSeek Harness built once, with Node 24 or later (the server runs on the same Node):

```sh
npm run setup
```

Run it from the repository root:

```sh
npm run start:web
```

It serves on `http://127.0.0.1:5173`; set `HOST` or `PORT` to change that.

## Tests

`npm test` runs the tests in [`tests/`](tests) with Node's test runner; `npm run test:e2e` also runs [`tests/e2e/`](tests/e2e), which launch a run on the real server and engine against the engine's scripted model.

A unit test is `tests/<name>.test.mjs`; an end-to-end test is `tests/e2e/<name>.e2e.mjs`. Those are the names the root `package.json`'s `test` and `test:e2e` scripts run.

A browser test clicks inside a presented page, or any other sandboxed frame, with `clickInFrame` of [`frame-click.mjs`](tests/e2e/frame-click.mjs): Playwright's own click there is lost now and then.

An end-to-end test takes `startWebServer`, or `SERVER` for a server in a process of its own, from [`web-server.mjs`](tests/e2e/web-server.mjs), never from the server's own file: there the computer's file manager has a stand-in, so that a click on **Open folder** opens no window on your screen. `askedOfFileManager()` gives what it was asked to open. A unit test fails when a file starts the server another way.

### Mini Coder on a real model

Whether a small model really makes a game with Mini Coder is told by a live test, the acceptance test of [issue 31](https://github.com/ddonofrio/littlewhale/issues/31). Run it after changing one of Mini Coder's prompts, agents, or tools, from the repository root:

```sh
LITTLEWHALE_E2E=live node --test web/tests/e2e/mini-coder-acceptance.e2e.mjs
```

It needs:

- DeepSeek Harness built (`npm run setup`) and Node 24 or later;
- Chrome or Chromium on the computer;
- an OpenRouter provider with its key in your own LittleWhale, in `~/.littlewhale/providers.json`; without one the test is skipped. Your profile is only read;
- the sandbox of the operating system, which Mini Coder's harness requires to run commands (`os-sandbox`, `os-required`). macOS has it; on Linux it is `bwrap`, which a container often lacks. Without it every `bash` call of an agent is refused, and the run says less about the prompts.

It costs money, as every live test does, and may take many minutes. It waits up to 60 for the game; `LITTLEWHALE_MINI_CODER_MINUTES=90` before the command changes that. It tries once, not three times, so that each run has one report.

The test starts LittleWhale on a temporary profile and does in Chrome what a person would: it opens Mini Coder, sets up OpenRouter and `qwen/qwen3.5-9b` in the chat's footer, asks for a falling-block game, plays it in the chat with the arrow keys, follows its links (**Open folder** reaches the tests' stand-in, so no window opens), looks for everything in Advanced View, and opens Mini Coder again. The first line it prints has an address at which to watch the run in your own browser; do not click there while it works.

It ends with a tuning report, printed and saved as `tuning-report.md` beside the run's logs in the temporary profile, with a picture of the game: each check with its outcome; the time and the cost; for each agent its turns, tool calls, tokens, and context at the end; the trouble, which is every failed call, retry, refusal, and notice in the order it came; and what each agent thought, said, and called. Its last lines say where the whole trace and the files are. The profile stays for you to read, without the key; delete it when you are done.

In the scripted mode the same file runs the scenario on the scripted model, once with a team that does well and twice with one that does not. That shows that the checks and the report hold, and nothing about a real model.

## When the user guide must change

What a user sees and does is described in the [user guide](../docs/README.md): a change to a view, a form, a button, or a default updates the matching page of the guide in the same commit ([which page](../docs/DEVELOPMENT.md)).

## Data kept in step with vendored files

- The [provider catalog](public/provider-catalog.js) follows the pi-ai provider list in [`vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts`](../vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts); update both together ([Inference providers](README.md#inference-providers)).
- The Unsloth files come from [`vendor/unsloth`](../vendor/unsloth/VENDORED.md). [`scripts/gen-unsloth-sampling.py`](scripts/gen-unsloth-sampling.py) turns them into `unsloth-sampling.generated.json` ([Model settings](README.md#model-settings)); after updating them, run from the repository root:

```sh
python3 web/scripts/gen-unsloth-sampling.py
python3 web/scripts/gen-unsloth-sampling.py --check
```
