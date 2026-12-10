# Testing

The engine is tested at two levels. **Unit tests** check each rule as a plain function. **End-to-end tests** drive a real runtime through the engine's public API ([api.md](api.md)) and check what a client would see. Nothing is tested through a browser.

| Command | Runs |
|---|---|
| `npm test` | Every unit test, of the Web interface and the engine |
| `npm run test:e2e` | Every end-to-end test on the scripted model |
| `LITTLEWHALE_E2E=live npm run test:e2e` | The end-to-end tests that need a live model |
| `LITTLEWHALE_E2E=all npm run test:e2e` | Both |
| `npm run test:e2e:coverage` | Fails when an equivalence class has no end-to-end test |

End-to-end tests need DeepSeek Harness built once (`cd vendor/deepseek && pnpm install && pnpm run build:artifacts`).

## Two models

**The scripted model** ([`testing/scripted-model`](../testing/scripted-model/README.md)) is a local server that speaks the OpenAI protocol and answers each request as the test says: a tool call, a broken tool call, a tool call written as text, an error, a stall. It makes a behavior happen on demand, so a test can assert exactly what the harness did about it. Most classes are tested on it.

**A live model** is a small model on OpenRouter, reached with the key of the OpenRouter provider saved in the user's LittleWhale profile (`~/.littlewhale/providers.json`). It shows that a real small model, given the harness's prompts and tool descriptions, does the thing unaided. Live tests cost money and vary from run to run, so:

- a live test asserts what the harness did (a tool ran, a file exists, a turn ended), never the model's words;
- it may try up to three times, and says how many tries it took;
- it is skipped, not failed, when no key is found;
- it uses the models named in [`testing/live.mjs`](../testing/live.mjs), each under one dollar per million tokens.

## Equivalence classes

Testing every value of every option is impossible, and testing one is not enough. Each thing the engine offers is split into classes of inputs the engine treats the same way, and every class has at least one end-to-end test.

### Options

| Kind | Classes |
|---|---|
| `toggle` | `on`, `off` |
| `select` | one per choice |
| `number` | `min` (the smallest value, enforced), `typical` (a value inside the range, enforced), `max` (the largest value is accepted and the node runs), and `unlimited` when the option allows no limit (the behavior never triggers) |
| `slider` | `min`, `typical`, `max` |
| `text` | `empty`, `set` |
| `list`, `rules` | `empty`, `one`, `many` |

An option that may differ per agent adds `per-agent`: two agents of one harness run with different values.

Values the definition must refuse (below the range, above it, the wrong type, an unknown choice) are classes of the [definition](../definition/README.md) itself, tested once per kind, not once per option.

### Behaviors

Each feature lists its behaviors in `feature.mjs`: what the harness does in a situation, such as "the third identical call in a row is answered with the earlier result". Each behavior is a class. A behavior marked `live` is tested on a live model.

### Tools

| Class | Meaning |
|---|---|
| `valid` | A typical call succeeds and its effect can be observed |
| one per parameter group the family declares | For example a read with a line range |
| `invalid-arguments` | Arguments that break the schema come back as an error the model can correct |
| `failure` | The tool's own failure, such as a missing file, is reported as a sentence |
| `boundary` | A call that reaches outside the environment or needs approval is handled by the rules |
| `limits` | Output past the cap, or a call past the time-out, where the tool has one |
| `live` | A live small model, asked in plain words, calls the tool unaided |

A family declares which of these apply to each tool and why the others do not.

### Presets

Each preset is a class: a definition that names it opens, takes the preset's values, and completes a turn.

### Naming and coverage

| Thing | Class id |
|---|---|
| An option's class | `<feature>.<option>:<class>` |
| A behavior | `<feature>#<behavior>` |
| A tool's class | `tool.<tool>:<class>` |
| A preset | `preset:<id>` |
| A definition rule | `definition#<rule>` |

A test names the classes it covers:

```js
import { covers, test } from "../../testing/index.mjs";

test("a tool call past the limit is refused", async (t) => {
  covers(t, "turn-limits.maxToolCalls:min", "turn-limits#refuses-past-budget");
  …
});
```

[`testing/coverage.mjs`](../testing/coverage.mjs) lists the classes the registries require and the classes the tests name, and reports the difference in both directions: a class without a test, and a test naming a class that does not exist.

### Tools that act on the user's machine

A tool that moves the pointer, types, or drives a visible browser cannot be tested unattended on the machine of whoever runs the suite. Its classes that need the real screen are marked `manual`, the coverage check counts them separately, and [manual-tests.md](manual-tests.md) says how to run each by hand.

## Writing an end-to-end test

```js
import { covers, test, harness, say, call } from "../../testing/index.mjs";

test("a write outside the environment is refused", async (t) => {
  covers(t, "environment#refuses-writes-outside");
  const h = await harness(t, {
    agents: [{ tools: ["write"] }],
    script: [call("write", { path: "/etc/x", content: "no" }), say("I could not write it.")],
  });
  const answer = await h.send("Write /etc/x");
  assert.equal(answer.error, false);
  assert.match(h.lastToolResult().text, /outside this run's environment/);
});
```

`harness` starts the scripted model and an engine in temporary folders, opens a node from a short description of a definition, and cleans up when the test ends. It exposes what a test asserts on: the answers, the events, the requests the model received, the files in the environment, and the interactions, which a test answers itself.
