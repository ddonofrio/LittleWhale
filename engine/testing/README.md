# testing

## What it does

What the engine's end-to-end tests are built on: the helpers a test imports to open a node on a scripted or live model ([`index.mjs`](index.mjs), [`harness.mjs`](harness.mjs), [`mounts.mjs`](mounts.mjs), [`live.mjs`](live.mjs)), and the equivalence classes with the check that each has a test ([`covers.mjs`](covers.mjs), [`coverage.mjs`](coverage.mjs)). Go here to write an end-to-end test or to find why `npm run test:e2e:coverage` fails; [docs/testing.md](../docs/testing.md) gives the rules the tests follow. Nothing here is part of the engine's public interface.

| Folder | What it holds |
|---|---|
| [`scripted-model/`](scripted-model/README.md) | The scripted model: a local server that speaks a provider's protocol and answers what each test scripts, and records the requests it receives. Go there to script a model's answer or to read what the runtime sent |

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
| `declaredClasses(files)` | `[{ id, file, line }]`: each string literal passed to a `covers(` call, read without running the file. Calls in comments, strings, and regular expression literals are skipped, and so are template literals with `${…}`. A `/` that starts no comment is a regular expression literal or a division by the token before it, as JavaScript reads it (`startsRegex`) |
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
  const h = await harness(t, { features: ["environment"], agents: [{ tools: ["read"] }], script: [call("read", { file_path: "/etc/hosts" }), say("Refused.")] });
  await h.send("Read /etc/hosts.");
  assert.equal(h.lastToolResult().error, true);
});
```

`test` is `node:test`'s, skipped when `LITTLEWHALE_E2E=live` runs only live tests.

### `harness(t, spec)`

[`harness.mjs`](harness.mjs) starts the scripted model and an engine in temporary folders, places files in the environment, opens a node, and registers cleanup on `t`.

**The engine runs exactly the features the test names** ([`mounts.mjs`](mounts.mjs)), so that a module's tests do not change when another module's default does. Without `features`, no feature is mounted; a feature the test depends on, such as `environment` for a refusal outside the folder, is named with the one under test. The tool families are those that list a tool of some agent of the spec, plus those named. A spec that sets options for a feature it does not name throws at once, saying to name it. `covers` checks class ids against the whole registry whatever is mounted. [testing.md](../docs/testing.md#a-test-runs-exactly-the-features-it-names) gives the rule and its reason.

| Spec field | Meaning |
|---|---|
| `agents` | Agents as partial definitions. The first is `lead` unless it has an id, later ones `agent-<n>`; each runs the scripted model named by its id unless it gives `models`; `input` sets that model's inputs |
| `swarm` | Fields over the swarm, which holds every agent with the first starting on launch |
| `swarms` | The definition's swarms, in place of that one swarm |
| `options`, `agentOptions`, `preset` | As in a definition |
| `script` | The first agent's script, or `{ "<agent id>": script }` |
| `routes`, `onExhausted` | Passed to the scripted model |
| `providerURL(baseURL)` | The address the provider is reached at, given the scripted model's own: a proxy in front of it, to make the provider unreachable and bring it back |
| `providerKind` | The kind of the scripted provider: `custom` (OpenAI-compatible, on Chat Completions) by default; a kind of the provider table, such as `openai`, to run the route that kind takes (OpenAI's own API is called on Responses) |
| `client` | What the node's client answers: `{ approvals, questions }`, and the tools it runs (`tools`) |
| `mcpServers` | The definition's MCP servers; agents name theirs in `mcpServers` |
| `services` | The definition's services, by id, each on the scripted provider with the model `<id>` unless it names another (`servicesOf`): `services: { embeddings: {} }`. A live harness gives `embeddings` the live embeddings model |
| `endpoints` | The scripted model's answers of its other endpoints, such as `{ embeddings: (request) => answer }`, to set the vectors a test needs |
| `secrets` | Secrets besides the scripted provider's key, such as an MCP server's (`{ "mcp:<name>": { env, headers } }`) |
| `files` | `{ "<path>": "<text>" }` placed in the environment before the node opens |
| `features` | The features the engine mounts: ids of the registry or feature objects (a test's fixture), in the registry's order then the objects in the order named; `"all"` for the whole registry; none when left out |
| `families` | Tool families mounted besides those that list a tool of some agent: ids or family objects; `"all"` for the whole registry |
| `answer(request, h)` | Answers each interaction; return `undefined` to answer by hand with `h.answer(id, response)` |
| `log` | The engine's log function |
| `clock` | The engine's clock, `{ now, setTimeout, clearTimeout }`, which times its schedules; a test's own clock lets it move time ([features/scheduling/clock.mjs](../features/scheduling/clock.mjs)) |

| Member of the result | Meaning |
|---|---|
| `h.node`, `h.engine`, `h.model`, `h.definition`, `h.folder`, `h.home` | The node, the engine, the scripted model, the definition, the environment folder, the engine's home. The two folders are real paths, links resolved, as the engine reports them |
| `h.send(text \| message)` | Sends to the lead and records the answer in `h.answers` |
| `h.events`, `h.eventsOf(type)`, `h.sessionEvents(session)` | Every event so far; one type's (of the first node); one session's log entries |
| `h.requests(agentId)`, `h.requested(count, agentId)` | The requests an agent's model received; wait until it has received `count` (a stream starts before its request arrives) |
| `h.lastToolResult(session)` | `{ name, text, error, data }` of the last `tool/result` |
| `h.files()` | `{ "<path>": "<text>" }` of the environment |
| `h.next(type, match)` | The next matching event |
| `h.seen(type, match)` | The first matching event of any node, whether it came already or not: what a step's `until` waits for |
| `h.open(overrides)`, `h.request(overrides)` | Open another node of the engine (with `{ session }` to continue one); the open request it uses |

`buildDefinition(spec, provider, modelFor)` and `scriptedModels(spec, agentIds)` are the pure parts, tested in [`harness.test.mjs`](harness.test.mjs). `mountsOf(spec, definition)` gives the features and families the engine mounts, from [`mounts.mjs`](mounts.mjs): `mountedFeatures(named, registry)`, `mountedFamilies(named, agents, registry)`, and `checkNamedOptions(spec, features)`, tested in [`mounts.test.mjs`](mounts.test.mjs).

### Waiting for an event

A test that acts while an agent works holds the model's answer with the step option `until` (a function returning a promise, called with the request; see the [scripted model](scripted-model/README.md#steps)) and resolves it on the event it means: `h.requested(n, agentId)`, `h.seen(type, match)`, or a `Promise.withResolvers()` it resolves after steering or stopping. A delay (`delayMs`) shapes a stream; it never orders two events.

### Live tests

[`live.mjs`](live.mjs) holds the live models (`LIVE_MODELS.primary` `qwen/qwen4-35b-a3b`, `LIVE_MODELS.second` `qwen/qwen3.5-9b`, and `LIVE_MODELS.embeddings` `baai/bge-base-en-v1.5`, OpenRouter's embeddings model for a harness that declares the `embeddings` service), `e2eMode()` (`LITTLEWHALE_E2E`: `scripted` by default, `live`, or `all`), and `liveKey()`, which reads the OpenRouter provider's key from `~/.littlewhale/providers.json`. The key goes to the engine as a node secret only; it is never printed or written. The one exception is Mini Coder's acceptance test ([`web/tests/e2e/mini-coder-acceptance.mjs`](../../web/tests/e2e/mini-coder-acceptance.mjs)), which types it in the provider form of a temporary profile, as a user does, and removes it from there when it ends.

```js
liveTest("a live small model asked to create a file writes it with the given content", async (t, live) => {
  covers(t, "tool.write:live");
  const h = await liveHarness(t, { agents: [{ tools: ["write"] }] }, live);
  …
});
```

`liveTest` skips the test, with the reason, in `scripted` mode or without a key, and otherwise tries it up to `LIVE_TRIES` (3) times, saying in a diagnostic which try passed; `liveTest(name, fn, { tries: 1 })` changes that for a test too long to repeat. `liveHarness(t, spec, live)` opens a node like `harness` whose agents run the live model on OpenRouter.

### Limits

- The coverage script reads `covers(` calls with a tokenizer, not a JavaScript parser: a `/` after a `}` is read as the start of a regular expression literal, which is wrong after an object literal (`({}) / 2` is fine, `x = {} / 2` is not).
