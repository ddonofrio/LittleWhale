# runtime

## What it does

The engine's Cordis plugins inside the runtime child, which every feature shares: the bridge to the host, the health report, request labels for the gateway, the tool surface of each agent preset, the lead's preset, the live stream and controls, and the branching of a saved session. None of them writes to stdout, which carries the SDK protocol.

## How to use it

Compile mounts them ([`compile/baseline.mjs`](../compile/baseline.mjs)); features use the `littlewhale` service, and tools that need a model that is not a chat model use `littlewhaleServices` (below):

| Member | Meaning |
|---|---|
| `littlewhale.node`, `littlewhale.paths` | The node's id and folders (`environment`, `node`, `swarmMemory`) |
| `littlewhale.emit(type, data)` | Tell the host something: `notice` and `show` become events of those types, any other type a `feature` event. `health`, `stream`, and `agent` are the engine's own and refused |
| `littlewhale.command(name, handler)` | Answer `node.command(name, params)` |
| `littlewhale.commandOf(name)` | The handler another plugin answers a command with, or undefined: the skills feature runs a user's `/compact` through it |
| `littlewhale.hostRequest(method, params)` | Ask the host and wait for its answer. The host answers `approval` (the approval-flow feature's), `schedule` (the schedule tools'), and `usage` (`{ id, wait }`: the gateway's report of the request whose `usageId` request field is `id`, `{ usage, route, model, status, purpose }` or null; the cost-accounting feature's), and `lead-session` (`{ session, previous }`: the lead continues in `session`, which the host resumes, when `previous` is its session and it is idle; resolves `{ switched, session }`; the file-history-revert feature's); any other method is refused |
| `littlewhale.request(agent, fields)` | Fields of that agent's next model request, which the gateway's transforms read; cleared once sent. Calls before one request merge: a key set again moves last and replaces the earlier value, and object values merge one level deep. The well-known fields (`toolChoice`, `dropTools`, `responseFormat`, `sampling`, `templateArguments`, `stop`, `prefill`, `maxTokens`) are applied by the gateway's request-fields transform ([gateway](../gateway/README.md#request-fields)); others are read by a feature's own transform. Fields are cleared per HTTP request, so a field meant for every attempt, retries included, is set around each call (on `llm/stream`) |

## How it works

| File | Job |
|---|---|
| [`dsh.mjs`](dsh.mjs) | The one place that knows where DeepSeek Harness's built packages are (`LITTLEWHALE_DSH`, else `vendor/deepseek`); imports them by real path; imports a package one of them depends on from that package's own `node_modules` (`importDshDependency`, such as the MCP SDK for a test's MCP server), or one a dependency of theirs depends on (`importDshDependencyOf`, such as `playwright-core` for the browser family); reads pi-ai's model catalog |
| [`framing.mjs`](framing.mjs) | The bridge's framing, shared with the host: one JSON value per line; requests `{id, method, params}`, responses `{id, result}` or `{id, error: {code, message}}`, notifications `{method, params}` |
| [`bridge.mjs`](bridge.mjs) | Connects to `LITTLEWHALE_BRIDGE`, sends `{hello: {token, node, pid}}`, waits for `{welcome: {}}`, and provides `littlewhale` |
| [`health.mjs`](health.mjs) | After the loader settles and on every row state change, sends `health {ok, rows: [{id, state, error}], pending}`: failed rows anywhere, engine rows waiting for a service (named), rows still loading, and presets the registry marks broken |
| [`headers.mjs`](headers.mjs) | On `llm-pi-ai/request-headers`, adds `x-littlewhale-session`, `-turn`, `-step` (followed from `step/start` events), `-purpose`, and `-request` (base64url JSON of the fields) |
| [`surface.mjs`](surface.mjs), [`tool-surface.mjs`](tool-surface.mjs) | Each preset's tool executor: DeepSeek Harness's native pipeline with lookup narrowed to the surface. The model sees only the listed tools under their library ids; any other call gets the pipeline's unknown-tool error. Features add settings beside the surface (compile's `executor`): `maxParallel`, the agent's limit on calls running at once, which replaces the limit the agent loop passes with each batch (tool-call-parallelism); and `presentation: "ptc"`, which installs the code family's program executor ([`tools/code/executor.mjs`](../tools/code/executor.mjs)) instead: the model is offered only `run_code`, and programs reach the surface's tools, under their library ids, and no others (tool-presentation); and `dynamic`, `[{ prefix, label }]`: tools registered while the node runs under one of the prefixes (an MCP server's) join the surface under their own names, after the listed ones, their descriptions led by `label` (mcp). A visible surface tool that carries `DEFERS` (a list of prefixes) hides the dynamic tools under them, except copies marked `LOADED` registered in the agent's own scope (`mcp_tool_search`) |
| [`lead.mjs`](lead.mjs) | Puts each root agent on the lead's preset; a resumed session with turns is composed again with the preset its log names |
| [`services.mjs`](services.mjs) | Provides `littlewhaleServices`, through which a plugin reaches a model that is not a chat model: `has(id)`, `get(id)` (`{ providerId, modelId, api, settings }` or null), `ids()`, `request(id, { path, body, form, method, signal, session })`, which sends a JSON request (or, with `form`, a multipart form, such as a transcription's audio file) to a path under the service's provider at the gateway (the gateway adds the key), with the service's model when the body or form names none and `x-littlewhale-purpose: <service id>`, and resolves `{ ok, status, contentType, json, text, bytes }`, and `errorText(id, answer)`, the provider's words for an answer that is not a success. A service the node lacks, or a provider that cannot be reached, rejects with a sentence |
| [`shown-files.mjs`](shown-files.mjs) | `fileShow({ session, base, files })`: the one shape of a `show` event of files ([api.md](../docs/api.md#show-events)), each path made absolute against `base`, its size read, and its media type guessed from its name (`mediaTypeOfPath`) when the tool knows none. The render, code, and media families build their events with it |
| [`fork.mjs`](fork.mjs) | Answers the host's `fork` (`{ session, cwd }`): writes a new stored session holding `session`'s log up to its last completed turn (`forkBoundary`, ported from DeepSeek Harness's `latestCompletedPrefixBoundary`; DeepSeek Harness's `buildForkSeed`), with `cwd` as its folder and the record `plugin:littlewhale/fork` (`{ from, endSeq }`) after the copied prefix, and resolves `{ session, from, inherited }`. Its errors are the cause alone (`it does not exist.`, `it has no completed turn to branch from.`), which the host prefixes with the session's id. The saved log is read without its lock and never written. The host then resumes the new session (`engine.open` with `fork`) |
| [`live.mjs`](live.mjs) | `stream {session, turn, step, kind, text, tool}` (`start`, `reasoning`, `text`, `tool`, `end`; deltas joined, at most one message per 50 ms per session), `agent {session, parent, name, agentId, change, status}`, and the host's `steer`, `stop` (a stop sent before its turn is held for it; whether the queue is kept is `littlewhaleCancelPolicy`'s), `interrupt`, `agents`. It also wakes an idle agent whose queue still holds a prompt of the host that came while it ran: DeepSeek Harness's driver stops without reading its queue when a turn ends before its first step (a turn woken by a message taken out again) or a step is refused |

## What it took from which project

`fork.mjs`'s `forkBoundary` is ported from DeepSeek Harness's `packages/api/session-controller/src/commands.ts` (`latestCompletedPrefixBoundary`, MIT). `lead.mjs` and `live.mjs` are ported from LittleWhale's `web/runtime/cordis/lead-preset.mjs` and `live.mjs` (the live side moved from files to the bridge). `tool-surface.mjs` follows DeepSeek Harness's `tool-executor-native` (MIT).

## Limits

- A row DeepSeek Harness's base profile leaves waiting for an optional service is not reported; only the engine's own rows (and their groups) are.
- If the loader never settles, the health report goes out after `SETTLE_MS` as it stands.
- DeepSeek Harness adds a runtime-context reminder (the working directory) to the first user message of a session from its agent loop; the `system-prompt` row's `includeRuntimeContext: false` does not remove it.
