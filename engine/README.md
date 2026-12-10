# Little Whale Harness engine

## What it does

The engine runs a harness: a client gives it a definition and an environment folder, sends messages, and receives events. Each running harness is a node: one DeepSeek Harness child process with the engine's rows, a bridge to the host, and model traffic through the engine's gateway. [docs/architecture.md](docs/architecture.md) explains the parts; [docs/api.md](docs/api.md) is the public interface.

## How to use it

```js
import { createEngine } from "./engine/index.mjs";

const engine = await createEngine({ home: "/Users/me/.littlewhale" });
const node = await engine.open({
  definition,                                   // docs/concepts.md
  environment: { folder: "/work/site" },
  secrets: { openrouter: "<key>" },             // by provider id; kept on the host
  client: { approvals: true, questions: true }, // what this client answers
});
node.on("interaction", (request) => node.answer(request.id, { choice: "once" }));
const answer = await node.send({ text: "Add a contact page." });
await node.close();
await engine.close();
```

DeepSeek Harness must be built once: `cd vendor/deepseek && pnpm install && pnpm run build:artifacts`.

| Folder | Module |
|---|---|
| [`definition/`](definition/README.md) | Checks a definition and completes it from a preset |
| [`compile/`](compile/README.md) | Turns a checked definition into the rows, environment, and routes a node starts with |
| [`host/`](host/README.md) | Starts the runtime child, serves the bridge, and is the node the client holds |
| [`gateway/`](gateway/README.md) | The local HTTP server between the runtime and the model providers |
| [`runtime/`](runtime/README.md) | The engine's Cordis plugins inside the child |
| [`features/`](features/index.mjs) | One folder per harness feature; [`environment`](features/environment/README.md) |
| [`tools/`](tools/index.mjs) | One folder per tool family; [`files`](tools/files/README.md), [`ask-user`](tools/ask-user/README.md) |
| [`testing/`](testing/README.md) | The scripted model, the end-to-end helpers, and the coverage check |

`npm test` runs the unit tests, `npm run test:e2e` the end-to-end tests on the scripted model (`LITTLEWHALE_E2E=live` or `all` adds the live ones), and `npm run test:e2e:coverage` checks that every equivalence class has a test.

## How it works

`createEngine` starts one gateway and one bridge server. `engine.open` checks the definition, registers the node's provider routes at the gateway (with the keys), compiles the definition with the gateway's URLs and the bridge's address, sets the gateway transforms compile returned, writes the patch into `<home>/nodes/<node id>/`, and starts `dsh --profile sdk` with it through the SDK client. The node resolves once the runtime connected to the bridge and reported that every row loaded.

State under `home`: `dsh/` (DeepSeek Harness's home, shared by the nodes: sessions live there), `nodes/<node id>/` (each node's patch and process folder), `swarm-memory/`.

The registries [`features/index.mjs`](features/index.mjs) and [`tools/index.mjs`](tools/index.mjs) each hold one ordered list of ids and load the module of every id whose folder exists.

## What it took from which project

The engine runs on DeepSeek Harness (MIT): its agent loop, sessions, sandbox, SDK protocol, and the file and question tools. The lead preset and the live stream are ported from LittleWhale's own `web/runtime/cordis/`; the patch baseline from `web/runtime/dsh-patch.mjs`. Each module's README says what it took.

## Limits

Each module's README lists its own. The engine starts one child process per node, about half a second each on a built DeepSeek Harness.
