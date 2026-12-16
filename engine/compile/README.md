# compile

## What it does

Turns a checked definition into what a node starts with. It is a pure function: the same input gives the same output, and it touches no file, starts nothing, and knows no feature or tool family by name.

## How to use it

```js
import { compile } from "./compile/index.mjs";
import { gatewayRoutes } from "./compile/providers.mjs";

const { routes, problems } = gatewayRoutes(definition);         // what the host registers at the gateway, without keys
const out = compile({
  definition, features, families,
  paths: { environment, node, swarmMemory },
  node: "n1",
  baseURLs: { "<provider id>": access.baseURL("<provider id>") },
  bridge: { address, token },
  client: { questions: true, approvals: false },
  vendor, catalog: (kind) => catalogChatModels(kind),
});
// out: { rows, env, lead, presets, notes, transforms, timeouts }
```

| Output | Meaning |
|---|---|
| `rows` | The Cordis patch over DeepSeek Harness's `sdk` profile: rows that turn platform rows off or point them at the environment, then one `insert` of the engine's rows, the presets, and every contribution |
| `env` | Variables the child gets: the bridge's address and token, the node id, the gateway's own key variable, `DSH_PERMISSION_MODE=workspace-write`, `DSH_MAX_TOKENS_AS_SUCCESS=false`. Never a provider key |
| `lead` | The lead's preset, runtime route, model, and effort (`none` becomes `off`) |
| `presets` | Preset id (`lw-<agent id>`) → `{ agentId, name }` |
| `notes` | Sentences for the user, such as a tool an agent cannot be offered here and why |
| `transforms` | The gateway's request-fields transform first, then the transforms features return |
| `timeouts` | `{ firstByteTimeoutMs, idleTimeoutMs }` a feature set for the gateway, or null; the host passes it to `access.setTimeouts`. When set, every runtime route's own timers (`timeoutMs`, `streamIdleTimeoutMs`) are set to their maximum, so the gateway's decide |

## How it works

[`baseline.mjs`](baseline.mjs) holds the platform baseline:

- `OPTIONAL_ROWS`: every row of the `sdk` profile that does something no feature asked for, turned off, each with the feature or family that turns it back on;
- `platformRows`: the model routes, the system prompt without the harness identity or runtime context, and the environment as the sandbox's workspace root, the file sandbox's and the shell's `cwd`, and each session's working directory;
- `presetRow`: one `@deepseek-ai/dsh-agent-preset` per agent, with the agent's prompt as persona (`{{` broken so it is not read as a variable) and its tool surface;
- `runtimeRows`: the bridge, health, headers, and live plugins, the preset registry whose default is the lead's preset, the services plugin (where each of the definition's services is reached), and the lead plugin.

[`providers.mjs`](providers.mjs) builds the routes on both sides of the gateway. A runtime route takes the provider's kind as its name when the kind is a pi-ai catalog provider used by one provider only, so the catalog describes its models; otherwise it is `lw-<provider id>` and lists its models. A catalog route lists all its models when an agent uses one the catalog does not serve on the provider's own protocol: one the catalog lacks, or one it serves on another protocol at another address, such as an aggregator's `<vendor>/<model>` id the catalog sends to the vendor's own protocol. The route's base URL replaces the catalog's whole address and the gateway forwards to one address per provider, so such a model is called on the provider's protocol there. A route that lists its models names its wire protocol (`wireOf`): the one the provider's protocol speaks by default (`WIRE`: OpenAI-compatible is Chat Completions), unless the provider's kind gives its own (`wire` in `PROVIDER_KINDS`). Only the `openai` kind does: OpenAI's own API takes function tools beside a reasoning effort only on its Responses route, which pi-ai's catalog already gives every OpenAI model, so a model it lacks is listed on the same protocol and served beside them. Every other kind, OpenAI-compatible services of other companies included, and a custom provider, keep the default. A listed model the catalog does not serve on the provider's protocol declares the reasoning levels the definition gives it (`efforts`) as its profile's `reasoningEfforts`, each sent as its own name and not thinking as sending nothing; a model the catalog serves on it keeps the catalog's. Every route points at the gateway and names `LITTLEWHALE_GATEWAY_KEY`, which holds a fixed word: the gateway replaces it with the real key. The gateway also gets a route for each provider only a service names (`gatewayRoutes`), which the runtime reaches through `littlewhaleServices`, not as a chat route; `serviceRoutes` gives each service's gateway URL, wire format, model, and settings.

[`index.mjs`](index.mjs) merges contributions. Each feature's `compile` is given the definition, its options, the runtime route of each provider id (`routes`), the gateway's URL of each provider id (`baseURLs`), the tool families (`families`), whose declarations say what each tool's arguments are ([definition/arguments.mjs](../definition/arguments.mjs)), and `declarations(agent)`, what each of the agent's tools declares by name: the families' tools it has, and the tools features register for it and declare with their `declareTools` (`agentDeclarations`, read from every feature before any compiles; a feature that declares a tool a family declares for the agent, or that another feature declares, is an error naming both). It returns root rows, preset rows (a list, or a function of the agent), settings of each agent's tool executor (`executor`, an object or a function of the agent, merged into the configuration of its `littlewhale-tool-surface` row beside the surface; two features setting one key, or any feature setting `tools`, is an error), tools the feature registers itself and offers to an agent (`tools`, `{ "<id>": { from } }` or a function of the agent, such as structured-output's `structured_output`; added to the surface after the families' tools, and an error when a family offers that id), patches of platform rows (`patch: [{ id, config }]`, such as the subagent service's own limits, placed after the platform baseline), gateway transforms, notes, and the gateway's time-outs (one feature only); each family's `compile` is called once per agent with the tools that agent has and the node can run, and the runtime route of each provider id (`routes`), and returns root rows, preset rows, a surface, and notes. Two contributions that set the same row id with different contents are an error naming both. A row two contributions give identically (the knowledge index's, which the knowledge family and the features that use the index all give) is mounted once. A tool whose `needs` the node lacks (a client that answers questions or approvals, a client that shows a kind of show event, a platform, a program, a service the definition names no model for) is not offered, and a note names the tool, the agent, and why. The health row is told every row id the engine inserted and every preset.

## What it took from which project

`OPTIONAL_ROWS`, the routes, `uncatalogued` models, the preset rows, and `literalPrompt` are ported from LittleWhale's `web/runtime/dsh-patch.mjs`; the provider addresses from `web/public/provider-catalog.js`.

## Limits

- A row of the `sdk` profile not in `OPTIONAL_ROWS` stays on; a new DeepSeek Harness row must be added there to be turned off.
- `needs.provider` is not checked yet; `client`, `platform`, `binary`, and `service` are.
- Two providers of the same catalog kind both get `lw-` routes and must list their models.
