## Coverage

Every option, behavior, tool, and preset is split into equivalence classes ([testing.md](../docs/testing.md#equivalence-classes)), and each class needs an end-to-end test that names it.

[`covers.mjs`](covers.mjs) lists the classes, as `[{ id, on }]` with `on` one of `scripted`, `live`, `manual`:

| Function | Returns |
|---|---|
| `classesOfOption(featureId, option)` | `<feature>.<option>:<class>` for each class of the option's kind, plus `per-agent` when it is declared `perAgent`; all `scripted` |
| `classesOfFeature(feature)` | Its options' classes, then `<feature>#<behavior>` for each behavior, tested where the behavior says |
| `classesOfFamily(family)` | `tool.<tool>:<class>` for each class each tool declares in `tools[].classes` |
| `classesOfPresets()` | `preset:<id>` for each preset |
| `requiredClasses({ features, families })` | All of them, each once; the presets only once there is a feature |
| `covers(t, ...ids)` | Called in a `node:test` test to name the classes it covers. Throws at once, naming the id, when an id is not a required class of the registered features and families. `coversFor({ features, families })` makes one for other registries |

[`coverage.mjs`](coverage.mjs) compares them with the tests:

| Function | Returns |
|---|---|
| `findTestFiles(root)` | The `*.e2e.mjs` files under `<root>/engine`, outside `node_modules` |
| `declaredClasses(files)` | `[{ id, file, line }]`: each string literal passed to a `covers(` call, read without running the file. Calls in comments and strings are skipped, and so are template literals with `${…}` |
| `coverage({ root, features, families })` | `{ required, declared, missing, unknown, manual }`: `missing` holds the required classes no test names, manual ones aside; `unknown` the names that are no class; `manual` the classes tested by hand |
| `report(result)` | `{ text, exitCode }` |

`npm run test:e2e:coverage` runs `coverage.mjs` as a script. It prints the classes without a test, grouped by feature, by family, then the presets; the tests naming a class that does not exist, with file and line; and the manual classes separately, which [manual-tests.md](../docs/manual-tests.md) says how to test. It exits 1 when a class has no test or a test names a class that does not exist; manual classes never fail it.

Pass class ids to `covers` as string literals, so the script can read them.

## End-to-end helpers

An end-to-end test imports everything from [`index.mjs`](index.mjs): `test`, `covers`, `harness`, `liveHarness`, `liveTest`, the scripted model's steps (`say`, `call`, `calls`, `callRaw`, `raw`, `fail`, `overflow`, `rateLimit`, `serverError`, `hang`, `disconnect`, `empty`) and readers (`lastUserText`, `toolResults`, `toolNames`, `systemText`).

```js
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

test("a read outside the environment is refused by the environment rule", async (t) => {
  covers(t, "tool.read:boundary");
  const h = await harness(t, { agents: [{ tools: ["read"] }], script: [call("read", { file_path: "/etc/hosts" }), say("Refused.")] });
  await h.send("Read /etc/hosts.");
  assert.equal(h.lastToolResult().error, true);
});
```

`test` is `node:test`'s, skipped when `LITTLEWHALE_E2E=live` runs only live tests.

### `harness(t, spec)`

[`harness.mjs`](harness.mjs) starts the scripted model and an engine in temporary folders, places files in the environment, opens a node, and registers cleanup on `t`.

| Spec field | Meaning |
|---|---|
| `agents` | Agents as partial definitions. The first is `lead` unless it has an id, later ones `agent-<n>`; each runs the scripted model named by its id unless it gives `models`; `input` sets that model's inputs |
| `swarm` | Fields over the swarm, which holds every agent with the first starting on launch |
| `swarms` | The definition's swarms, in place of that one swarm |
| `options`, `agentOptions`, `preset` | As in a definition |
| `script` | The first agent's script, or `{ "<agent id>": script }` |
| `routes`, `onExhausted` | Passed to the scripted model |
| `providerURL(baseURL)` | The address the provider is reached at, given the scripted model's own: a proxy in front of it, to make the provider unreachable and bring it back |
| `client` | What the node's client answers: `{ approvals, questions }` |
| `files` | `{ "<path>": "<text>" }` placed in the environment before the node opens |
| `features`, `families` | Added to the registries, for tests of the engine itself |
| `answer(request, h)` | Answers each interaction; return `undefined` to answer by hand with `h.answer(id, response)` |
| `log` | The engine's log function |

| Member of the result | Meaning |
|---|---|
| `h.node`, `h.engine`, `h.model`, `h.definition`, `h.folder`, `h.home` | The node, the engine, the scripted model, the definition, the environment folder, the engine's home |
| `h.send(text \| message)` | Sends to the lead and records the answer in `h.answers` |
| `h.events`, `h.eventsOf(type)`, `h.sessionEvents(session)` | Every event so far; one type's (of the first node); one session's log entries |
| `h.requests(agentId)`, `h.requested(count, agentId)` | The requests an agent's model received; wait until it has received `count` (a stream starts before its request arrives) |
| `h.lastToolResult(session)` | `{ name, text, error, data }` of the last `tool/result` |
| `h.files()` | `{ "<path>": "<text>" }` of the environment |
| `h.next(type, match)` | The next matching event |
| `h.open(overrides)`, `h.request(overrides)` | Open another node of the engine (with `{ session }` to continue one); the open request it uses |

`buildDefinition(spec, provider, modelFor)` and `scriptedModels(spec, agentIds)` are the pure parts, tested in [`harness.test.mjs`](harness.test.mjs).

### Live tests

[`live.mjs`](live.mjs) holds the live models (`LIVE_MODELS.primary` `qwen/qwen4-35b-a3b`, `LIVE_MODELS.second` `qwen/qwen3.5-9b`), `e2eMode()` (`LITTLEWHALE_E2E`: `scripted` by default, `live`, or `all`), and `liveKey()`, which reads the OpenRouter provider's key from `~/.littlewhale/providers.json`. The key goes to the engine as a node secret only; it is never printed or written.

```js
liveTest("a live small model asked to create a file writes it with the given content", async (t, live) => {
  covers(t, "tool.write:live");
  const h = await liveHarness(t, { agents: [{ tools: ["write"] }] }, live);
  …
});
```

`liveTest` skips the test, with the reason, in `scripted` mode or without a key, and otherwise tries it up to `LIVE_TRIES` (3) times, saying in a diagnostic which try passed. `liveHarness(t, spec, live)` opens a node like `harness` whose agents run the live model on OpenRouter.

### Limits

- The coverage script reads `covers(` calls without parsing JavaScript, so a regular expression literal holding a quote earlier in the file hides the calls after it; write such a character as `.` or use a string.
