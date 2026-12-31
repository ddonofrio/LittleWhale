# Developing the perplexity-signal experiment

How the recorder and the analysis are built and tested. What the recorder does and writes is in [README.md](README.md), and what the analysis does in [its own](analysis/README.md); how a change and its pull request are made is in the root [DEVELOPMENT.md](../../DEVELOPMENT.md).

## Rules

- Node's built-in modules only, on Node 22 and 24: the recorder runs without LittleWhale's setup.
- Write the bytes to disk before reading them. Everything derived is read back from the recorded bytes, so a mistake in the parser is mended without a new run.
- Hide no failure: a check that does not hold, a parser that throws, and a reply that breaks off are all in `meta.json`.
- LittleWhale does not know the recorder, and the recorder imports nothing of LittleWhale.
- The analysis carries out a procedure that was fixed before any run existed: the five looks, their signals and controls, and the thresholds of the verdict are not parameters. A detail the procedure left open is a named parameter with a default, written into every output, and changed only before the values are opened.
- A statistic is tested against values worked out by hand, and the looks on synthetic recordings with an effect, with none, and with too few events.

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

## Tests

```sh
node --test "experiments/perplexity-signal/recorder/*.test.mjs" "experiments/perplexity-signal/analysis/*.test.mjs"
```

They need no model, no network, and no setup. `npm test` does not run them. A change to a field LWIE returns changes `fake-upstream.mjs` first.
