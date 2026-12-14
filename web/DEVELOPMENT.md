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

## When the user guide must change

What a user sees and does is described in the [user guide](../docs/README.md): a change to a view, a form, a button, or a default updates the matching page of the guide in the same commit ([which page](../docs/DEVELOPMENT.md)).

## Data kept in step with vendored files

- The [provider catalog](public/provider-catalog.js) follows the pi-ai provider list in [`vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts`](../vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts); update both together ([Inference providers](README.md#inference-providers)).
- The Unsloth files come from [`vendor/unsloth`](../vendor/unsloth/VENDORED.md). [`scripts/gen-unsloth-sampling.py`](scripts/gen-unsloth-sampling.py) turns them into `unsloth-sampling.generated.json` ([Model settings](README.md#model-settings)); after updating them, run from the repository root:

```sh
python3 web/scripts/gen-unsloth-sampling.py
python3 web/scripts/gen-unsloth-sampling.py --check
```
