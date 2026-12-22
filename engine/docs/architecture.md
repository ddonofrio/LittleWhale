# Architecture

Little Whale Harness is the engine that runs a harness: the agents of its swarms, the loop each agent turns in, the tools they call, and what fills their context windows. A client hands the engine a **definition** and an **environment**, sends messages, and receives events. LittleWhale's Web interface is one client; a workflow that connects several harnesses is another. The engine knows nothing about either.

The engine is built on [Cordis](../../vendor/deepseek/docs/cordis-primer.md) and on DeepSeek Harness's packages (`vendor/deepseek`), which supply the agent loop, the session log, the model adapters, the sandbox, and many tools. Behaviors that come from Kilo Code and Unsloth Studio are ported onto the same hooks. The harness a user configures is one harness with one set of options; [provenance.md](provenance.md) records where each came from.

## The two sides

```
 client (Web server, a workflow, a test)
   │  definition, environment, messages            events, interactions
   ▼                                                        ▲
┌──────────────────────────── host side (the client's process) ─────────────────────────┐
│ index.mjs   createEngine → engine.open(…) → node                                      │
│ definition/ checks a definition and fills it from a preset                            │
│ compile/    definition → rows, environment variables, gateway routes                  │
│ host/       starts the runtime, speaks the SDK protocol, serves the bridge            │
│ gateway/    local HTTP server between the runtime and the model providers             │
└───────────────┬──────────────────────────┬──────────────────────────┬─────────────────┘
        SDK protocol (stdio)        bridge (local socket)      HTTP (loopback)
┌───────────────┴──────────────────────────┴──────────────────────────┴─────────────────┐
│ runtime side (one child process per node: DeepSeek Harness, `sdk` profile + our rows) │
│ runtime/    bridge client, health report, tool surface, request headers               │
│ features/*  one Cordis plugin per harness feature                                     │
│ tools/*     one Cordis plugin, or DeepSeek Harness plugin rows, per tool family       │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

A **node** is one running harness. Each node is one child process, so a crash, a runaway tool, or a sandbox violation stays inside it, and its working directory is the environment's folder. The host side never loads Cordis.

### Three channels

| Channel | Carries | Why it exists |
|---|---|---|
| **SDK protocol** over the child's stdio | Prompts, session events, approvals, questions | DeepSeek Harness's own protocol ([`packages/sdk`](../../vendor/deepseek/packages/sdk/protocol/README.md)). It has no way to steer or stop one agent, and reaches only the root session |
| **Bridge**, a local socket the host listens on | Commands to any agent (steer, stop, select a model, compact), what models are writing as they write it, the health report, and whatever a feature needs to tell the host or be told | Everything the SDK protocol cannot carry |
| **Gateway**, an HTTP server on the loopback interface | Every request to a model provider | The runtime's adapter passes on only temperature and the token limit. The gateway owns the wire: sampling, `tool_choice`, repairing the stream before the adapter parses it, time-outs, and the provider keys, which never enter the child |

## Definition

A definition is a plain JSON value that says everything about a harness; [concepts.md](concepts.md) describes it field by field. [`definition/`](../definition/) checks it and reports every problem at once, and fills what it leaves out from a preset.

```js
{
  version: 1,
  name: "Review",
  preset: "littlewhale",                 // where missing options take their values: littlewhale | deepseek | kilo | unsloth
  providers: [{ id, kind, api, baseURL }],          // no keys: secrets are given to engine.open
  agents:    [{ id, name, description, toolDescription, models: [{ providerId, modelId, effort, sampling }], prompt, tools: ["read", "bash"], launches: ["<agent id>"] }],
  swarms:    [{ id, name, agents: [{ agentId, startOnLaunch, memory }], switchModel, switchEffort, subagents, messaging }],
  options:   { "<feature id>": { "<option id>": value } },
  agentOptions: { "<agent id>": { "<feature id>": { "<option id>": value } } },   // for options a feature lets differ per agent
  services:  { "<service id>": { providerId, modelId, …settings } },               // models that are not chat models (below)
  mcpServers: [{ name, transport, command | url }],                                 // MCP servers the node starts; agents name them in their own mcpServers
}
```

Options belong to features. Each feature declares its options once, in its `feature.mjs`: kind, range, the value each preset starts with, and what each source project calls it. The option registry is the features' declarations put together; the Web interface builds its form from it, and [options.md](options.md) is generated from it. Tools are named by their id in the [tool library](../../tools/README.md).

A preset is a name for a set of values, not a property of the harness. `littlewhale` is tuned for small models. `deepseek`, `kilo`, and `unsloth` reproduce those harnesses: an option one of them lacks takes the value that turns the behavior off.

## Compile

[`compile/`](../compile/) turns a checked definition into what a node starts with:

- **rows**: the Cordis patch applied over DeepSeek Harness's `sdk` profile. The platform rows (sessions, model runtime, sandbox, agent loop) come from that profile; the patch turns off what the engine replaces and inserts one agent preset per agent, the runtime plugins, and every feature's and tool family's rows;
- **environment variables** for the child, which hold the bridge's address and tokens, never a provider key;
- **gateway routes**, one per provider, which the host registers before the child starts.

Compile is a pure function: the same definition and paths give the same output, and it touches no file. Each feature and each tool family contributes through its own `compile`, so compile itself knows no feature by name.

```js
// features/<id>/feature.mjs
export default {
  id, title, summary,
  options: [{ id, kind, min, max, unlimited, choices, perAgent, advanced, when: { option, is: [values] }, label, help, presets: { littlewhale, deepseek, kilo, unsloth }, from: { deepseek, kilo, unsloth } }],
  behaviors: [{ id, text, on: "scripted" | "live" }],
  declareTools({ definition, optionsFor(agent), families, agent }) {   // optional: what each tool it registers for the agent declares
    return { "<tool name>": { paths, urls, commands, readOnly } | { as: { tool, arguments } } };
  },
  compile({ definition, options, optionsFor(agent), paths, families, declarations(agent) }) {   // families: the tool families, for their tools' declarations
    return { root: [rows], preset(agent) { return [rows]; }, tools(agent) { return { "<tool name>": { from } }; }, gateway: [transforms], notes: [] };
  },
};

// tools/<id>/family.mjs
export default {
  id, title,
  tools: [{ id, needs: { binary, platform, provider, service, client, shows }, paths: ["file_path", { arg: "input", as: "patch" }], urls: ["url"], commands: ["command"], readOnly: true, classes: [...] }],
  compile({ definition, agent, tools, options, paths }) {
    return { root: [rows], preset: [rows], surface: { "<tool id>": { from: "<name the plugin registers>" } }, notes: [] };
  },
};
```

`needs` says what must be there for compile to offer a tool: `binary`, a program on the PATH (or a list, any one of which will do); `platform`, `posix`, `win32`, or `darwin`; `provider`; `service`, a [service](#services-models-that-are-not-chat-models) the definition names; `client`, a client that answers `questions` or `approvals`; `shows`, a client whose `client.shows` names a kind of show event, such as `chart` or `html`. A tool whose need is missing is left out, and a note says which need and why.

A tool declares what its arguments name, so that rules read it instead of keeping their own lists of argument names ([`definition/arguments.mjs`](../definition/arguments.mjs)): `paths` are the arguments that hold a path, each an argument name, a dotted path with `[]` for every item of a list (`files[].path`), or `{ arg, as }` with `as` one of `path`, `glob` (the fixed folder before the first wildcard is the path), or `patch` (the paths an `apply_patch` text names); `urls` the arguments that hold an address; `commands` those that hold a shell command's text; `readOnly` that the tool changes nothing, and `writes`, of such a tool, the arguments that name a file it writes when a call gives them, as a screenshot kept in a file: that call is judged as a writing one. The environment, permission-rules, risk-classifier, shell-command-policy, network-egress, and plan-mode features read them; a tool that names none is left out of their path and address checks.

A tool a feature registers declares itself the same way, with the feature's `declareTools`, or declares that it is another name for a tool: `{ as: { tool, arguments } }`, the tool a call of it runs and the templates that fill that tool's arguments ([`mapArguments`](../definition/arguments.mjs)), as a [tool alias](../features/tool-aliases/README.md) does. Compile reads every feature's declarations before any feature compiles, refuses one that takes the name of a tool the agent's families declare, and gives each feature `declarations(agent)`: the agent's library tools' and its feature tools', by name. Each feature that judges a call from its tool's declaration takes `declarations(agent)` for every agent, by preset, and reads a call through [`callAsDeclared`](../definition/arguments.mjs), which turns a call of a tool declared `as` another into the call of that tool with the arguments it receives: the permission rules with the risk classifier, the environment, the shell-command policy, network egress, and plan mode judge an alias's call as its target's call, and the permission rules refuse, when the node opens, a rule that names an alias by its own name. When an answer allows the alias's call, the approval-flow feature lets the target's call it makes through if that call asks the same (`passOn`).

An option marked `advanced` is one few users change: a form shows it only when asked for every option. `when` names another option of the same feature and the values it must have for this one to matter; a form dims the option otherwise, and the engine reads it all the same.

`notes` are sentences for the user: a tool an agent has that cannot run here, and why. They reach the client as events when the node opens.

### Services: models that are not chat models

Some tools need a model that does not chat: an embeddings model for search by meaning, an image or video model, a speech or transcription model. A definition names them in `services`, by service id, each with a provider of the definition, a model of it, and settings of its own ([`definition/services.mjs`](../definition/services.mjs)):

```js
services: { embeddings: { providerId: "openrouter", modelId: "baai/bge-base-en-v1.5", dimensions: 768 } }
```

- **Ids.** The engine knows `embeddings`, `image`, `video`, `speech`, and `transcription`; another id, a provider the definition lacks, or an empty model is a problem of the definition.
- **Needs.** A tool that needs one declares `needs: { service: "<id>" }` in its family. When the definition names no model for it, compile leaves the tool out and a note says which and why, as for the other needs (`embed` needs `embeddings`).
- **Routes.** Every provider a service names gets a gateway route, so its key stays in the host like a chat provider's; compile gives the runtime each service's gateway URL, wire format, model, and settings (`serviceRoutes`), and no chat route for a provider only a service uses.
- **Reaching one.** In the runtime, [`runtime/services.mjs`](../runtime/services.mjs) provides `littlewhaleServices`: `request(id, { path, body })` sends a JSON request (or, with `form`, a multipart form) to a path under the service's provider through the gateway, which forwards any path under a provider's route and adds the key, with the service's model when the body names none, and returns the provider's answer as it came (`{ ok, status, json, text, bytes }`). What to ask for is the caller's: the knowledge index asks `embeddings` for `POST /embeddings`. A plugin that may run without the service asks `has(id)` first.
- **Tests.** The scripted model answers OpenAI's embeddings, image, speech, and transcription endpoints and OpenRouter's video jobs ([testing/scripted-model](../testing/scripted-model/README.md)); a test declares a service with `harness(t, { services: { embeddings: {} } })` and sets the answers it needs with `endpoints`.

## Host

[`host/`](../host/) starts the child with DeepSeek Harness's SDK client, completes the handshake, connects the bridge, and waits for the health report before `engine.open` resolves. A row that failed to load, or a plugin still waiting for a service, fails the open with its name; nothing degrades silently.

The node the client holds ([api.md](api.md)):

| Call | Effect |
|---|---|
| `node.send(message)` | Starts a turn of the lead agent; resolves with its answer |
| `node.steer(target, text)` | Gives a working agent a message it reads at its next step |
| `node.stop(target)` | Stops what one agent is doing; `node.interrupt()` stops every agent and keeps their conversations |
| `node.answer(id, response)` | Answers an interaction: an approval, a question, a plan review |
| `node.events()` | Everything that happens, in order |
| `node.close()` | Ends the child. Its session can be opened again with `engine.open({ session })` |

Events are the engine's own, documented in [api.md](api.md#events). One of them, `session`, carries the runtime's session log entries as DeepSeek Harness writes them; a client that draws traces or counts tokens reads those.

**Interactions.** When a tool needs approval or an agent asks a question, the host emits an `interaction` event and holds the runtime's request until `node.answer`. A client declares what it can answer when it opens the node; an interaction nobody can answer is refused at once, and the agent is told why. With the approval-flow feature mounted, an approval comes to the host as a bridge request (`approval`) that carries what the call names, the answers offered, and when it expires; the host times it and answers with the client's choice ([`host/approvals.mjs`](../host/approvals.mjs)). Without it, the host answers DeepSeek Harness's own `approval/request` with once or reject.

## Bridge

The host listens on a local socket (a Unix socket in the temporary folder, a named pipe on Windows) and gives each child the address and a token. Messages are JSON, one per line: requests with an `id`, responses, and notifications.

On the runtime side, [`runtime/bridge.mjs`](../runtime/bridge.mjs) connects and provides the `littlewhale` service to every other plugin:

| | |
|---|---|
| `littlewhale.emit(type, data)` | Tell the host something that need not outlive the process: a stream delta, a notice |
| `littlewhale.command(name, handler)` | Answer a command the host sends |
| `littlewhale.request(agent, fields)` | Set fields of that agent's next model request, which the gateway applies |
| `littlewhale.paths`, `littlewhale.node` | Folders and identity of this node |

What must survive a restart is written to the session log as a plugin record (`plugin:littlewhale/<feature>`), which reaches the client in the `session` events.

## Gateway

[`gateway/`](../gateway/) is one HTTP server per engine. A provider's route in the runtime points at `http://127.0.0.1:<port>/<node token>/<provider id>`; the gateway forwards to the provider with the real key.

Each request and each response passes through **transforms** that features contribute:

- a request transform edits the body before it leaves: sampling fields the adapter does not pass, `tool_choice`, the response format, template arguments;
- a stream transform edits the provider's answer before the runtime's adapter reads it: a tool call written as text becomes a tool call, broken arguments are repaired, a thought the model left in the text moves to the reasoning field.

The runtime labels every request with headers naming the session, the turn, the step, and the fields `littlewhale.request` set, so a transform knows which agent it serves. Transforms that rewrite a stream understand the OpenAI Chat Completions format; the request fields features set are also written into OpenAI's Responses format, and a Responses stream's usage is read as it passes untouched; requests in another provider's format pass through untouched, with their key added.

## Runtime

[`runtime/`](../runtime/) holds what every feature shares inside the child:

- **`dsh.mjs`**: the one place that imports DeepSeek Harness's built packages, by their path under `vendor/deepseek`.
- **`framing.mjs`**: the bridge's messages, one JSON value per line, shared with the host.
- **`bridge.mjs`**: the `littlewhale` service above.
- **`health.mjs`**: reports the rows that loaded and the ones that did not.
- **`live.mjs`**: the `stream` and `agent` messages the host turns into events, and the host's `steer`, `stop`, `interrupt`, and `agents`.
- **`tool-surface.mjs`** and **`surface.mjs`**: the tool executor of each agent's preset. It decides which tools the model sees, under which name and description, and maps each call back to the plugin that runs it. Tool plugins register what they register; the surface shows the agent only the tools its definition lists.
- **`late-tools.mjs`**: decides an agent's tools again for a request that follows a compaction, so a tool that a compaction makes available comes in that request and not one later.
- **`lead.mjs`**: puts the node's root agent on its preset, and again on resume.
- **`headers.mjs`**: labels model requests for the gateway.
- **`shown-files.mjs`**: the one shape of a `show` event of files, which every tool that shows files builds with it.
- **`side-request.mjs`**: the one way a plugin asks a model beside an agent's own loop, such as for a summary or a planner's review: a provider that is away is waited for, and a failure retried, by the rules and options of the agents' own requests.
- **`services.mjs`**: `littlewhaleServices`, which reaches the definition's services through the gateway (above).

A feature's plugin uses DeepSeek Harness's hooks ([the table](../../vendor/deepseek/docs/event-producer-consumer.md)):

| To do this | Use |
|---|---|
| Add or drop messages before a step, refuse a step | `agent/pre-step` |
| Allow, refuse, or ask about a tool call | `tools/pre-execute` |
| Bound a tool call's time | `tools/execute`, which may only change the signal |
| Change what a tool returned, or add context after it | `tools/post-execute` |
| Keep a turn going when the model stops | `agent/turn-stopping`, with `agent.steer` |
| Retry or give up on a failed request | `agent/request-error`, and `littlewhale/side-request-error` for a request made on the side |
| Ask a model beside an agent's loop | `createSideAsker` of `runtime/side-request.mjs` |
| Change what is sent to the provider, or what comes back | a gateway transform |

## Dependencies

The engine adds no package of its own. It uses Node's built-in modules and, through `runtime/dsh.mjs`, packages DeepSeek Harness already installs. A module that needs one of them says so in its README, and this list grows with it:

| Package | Used by | For |
|---|---|---|
| DeepSeek Harness's own packages | `runtime/`, `features/`, `tools/` (through `runtime/dsh.mjs` `importDsh`), `host/`, `index.mjs` | The loop, sessions, tools, the SDK client, and the recurrence rules of schedules |
| `@modelcontextprotocol/server`, `@modelcontextprotocol/node`, `zod`, dependencies of DeepSeek Harness's MCP client (through `runtime/dsh.mjs` `importDshDependency`) | `features/mcp/e2e/fixture-server.mjs`, `tools/unreal/e2e/unreal-server.mjs` | The MCP servers the end-to-end tests run |
| `playwright-core`, a dependency of the `@playwright/mcp` that DeepSeek Harness's experimental Playwright plugin installs (through `runtime/dsh.mjs` `importDshDependencyOf`), driving a Chrome or Chromium of the machine | `tools/browser/plugin.mjs` | The browser the browser tools drive |
| Node's `node:sqlite`, with its full-text search (FTS5) | `tools/knowledge/store.mjs` | The knowledge index: passages searched by words; vectors are kept beside them and compared in JavaScript |
| `@trycua/cua-driver`, the Cua Driver that DeepSeek Harness's experimental `computer-use-cua-driver-native` plugin installs (through `runtime/dsh.mjs` `importDshDependency`), run in the node's process | `tools/computer/cua.mjs` | The desktop the `computer` tool sees and controls: screenshots, pointer, keys, windows, apps, and the macOS permission check |
| `sharp`, a dependency of DeepSeek Harness's local attachment store (through `runtime/dsh.mjs` `importDshDependency`) | `tools/computer/picture.mjs`, `features/computer-use-policy/e2e/policy.e2e.mjs` | Resizing screenshots, their grey pixels, the pointer drawn on them, and JPEG encoding; a test reads a screenshot's pixels |

## What the engine does not do

- It does not connect harnesses to each other or decide whose turn it is: that is a workflow, a client.
- It does not store definitions, agents, or providers: the client does.
- It does not draw anything. A tool that shows something to a person emits an event, and the client draws it.
