# API

Everything a client uses is exported by [`engine/index.mjs`](../index.mjs). Nothing else under `engine/` is a public interface.

```js
import { createEngine } from "./engine/index.mjs";

const engine = await createEngine({ home: "/Users/me/.littlewhale" });
const node = await engine.open({ definition, environment: { folder: "/work/site" }, secrets: { "<provider id>": "<api key>" } });
const answer = await node.send({ text: "Add a contact page." });
console.log(answer.text);
await node.close();
await engine.close();
```

## `createEngine(options)`

| Option | Meaning |
|---|---|
| `home` | Folder the engine keeps its state in: sessions, node folders, the swarm memories, the [pull requests](#pull-requests)' records by default. Required |
| `vendor` | Folder of the built DeepSeek Harness. Default: `vendor/deepseek` next to `engine/` |
| `log` | `(level, message, detail) => void` for the engine's own diagnostics. Default: none |
| `clock` | `{ now, setTimeout, clearTimeout }` that times the [schedules](#schedules). Default: the system's |

Returns an engine. It throws when DeepSeek Harness is not built, with the command that builds it.

| Member | Meaning |
|---|---|
| `engine.open(request)` | Start a node; see below |
| `engine.check(definition)` | `{ ok, problems, definition }`: every problem of a definition, and the definition completed from its preset |
| `engine.options()` | The option registry: every feature with its options, for building a form |
| `engine.presets()` | The presets, each with its id, label, a one-line summary, and values |
| `engine.tools()` | The tool families, `[{ id, title, tools }]`, each tool `{ id, needs, when? }`. `needs` is what must be there for the tool to be offered (a program, a platform, a service, what the client answers or shows: [tools.md](tools.md)). `when`, for a tool that has one, ends the sentence "Offered to an agent whose tools list it, when …": what else the engine requires, such as an option or the agent's swarm (`the harness lets it ask the user (user-questions askUser)`). A tool left out for either reason is named in `node.notes` with why |
| `engine.services()` | The services a definition may name (`embeddings`, `image`, `video`, `speech`, `transcription`), each `{ id, title, summary }`; which tools need each is in their `needs` |
| `engine.schedules()`, `engine.cancelSchedule(id)`, `engine.on(type, listener)` | The engine's [schedules](#schedules) and its own events |
| `engine.sessions(options)`, `engine.session(id)`, `engine.removeSession(id)`, `engine.sweepSessions(options)`, `engine.importSession(request)` | The [sessions](#sessions) kept in the engine's home |
| `engine.image(id)` | The bytes of a picture a session event names (an `image` block's `attachment.attachmentId`, such as the screenshot in a `tool/result`), or `null` when none is kept by it |
| `engine.close()` | Close every node and the gateway |

## `engine.open(request)`

| Field | Meaning |
|---|---|
| `definition` | The harness to run ([concepts.md](concepts.md)). Required |
| `environment.folder` | The only folder the node's agents may read and write. Created when missing. Required |
| `environment.variables` | `{ "<NAME>": "<text>" }`: environment variables every process the agents' tools start gets, such as `GIT_AUTHOR_NAME`. An entry of the same name in the process-environment feature's `extraEnv` replaces one. They are written in the node's folder, so they hold no secret. Needs that feature. Default: none |
| `secrets` | `{ "<provider id>": "<api key>" }`, and an MCP server's secrets under `mcp:<name>` ([below](#mcp-servers)). Kept on the host side. A provider the definition's `services` name (an embeddings model, say) takes its key here like any other |
| `id` | The node's id, a short name unique in this engine. Default: a new one |
| `session` | The id of a session this definition's lead agent ran before, to continue it |
| `fork` | With `true`, the node does not continue `session`: it opens on a new session, a branch whose conversation starts as a copy of `session` up to its last completed turn ([below](#sessions)). Needs `session`. Default `false` |
| `client` | What the client can do: `{ questions: true, approvals: true, shows: ["html", "chart", "file"], tools: [...] }`; `shows` the kinds of [show events](#show-events) it draws, `tools` the tools it runs itself ([below](#client-tools)). Default: none of them |
| `context` | Text given to the lead agent with its first message and never shown as the user's |

Resolves with a node once the runtime reports healthy. Rejects with an `EngineError` whose `code` says why:

| Code | When |
|---|---|
| `DEFINITION_INVALID` | The definition has problems; `error.problems` lists them all |
| `RUNTIME_UNAVAILABLE` | DeepSeek Harness is not built, or the child did not start |
| `RUNTIME_UNHEALTHY` | A row failed to load; `error.rows` names each with its reason |
| `SESSION_UNAVAILABLE` | The session to continue does not exist or is open elsewhere; with `fork`, the session to branch does not exist, cannot be read, or has no completed turn (`The session <id> cannot be branched: <cause>`), or the runtime wrote the branch but could not continue it (`The branch of <id> cannot be continued: <cause>`; the branch is removed) |
| `INVALID_REQUEST` | The engine is closed, `id` is malformed or already open in this engine, `session` is not a string or is longer than 200 characters, `fork` is not a boolean, or `fork` is `true` without `session` |

## Node

| Member | Meaning |
|---|---|
| `node.id`, `node.session` | The node's id; the lead agent's session id |
| `node.forkedFrom` | The session the node's session was branched from (`engine.open` with `fork`), or `null` |
| `node.notes` | Sentences for the user from compiling the definition |
| `node.send({ text, images, files })` | Give the lead agent a message. `images` are `{ data, mimeType, name? }` (base64); `files` are `{ name, text }`, a file's text (turning a document into text is the client's job), each sent as `<attachment name=NAME>` … `</attachment>`, which the `attachments-in-context` feature delivers as its options say. Resolves with the answer of the turn that took the message up, or of the one a feature continued it in (smart-planner, after a cut reply). What a message sent while the lead works does (joins its turn, waits for the next one, or replaces it) is the `turn-lifecycle` feature's `incomingMessages` option; messages joined into one turn get that turn's answer |
| `node.steer(target, text)` | A working agent reads `text` at its next step. `target` is a session id, or `"lead"`. Resolves `false` when that agent is not working |
| `node.stop(target)` | Stop what one agent is doing. Stopping the lead ends the turn; its answer has `stopped: true`. A stop sent before the runtime received the lead's message stops that message's turn. Whether the agent's queued messages and background jobs survive is the `turn-lifecycle` feature's choice |
| `node.interrupt()` | Stop every agent and drop every queued message. Pending `send`s resolve with `interrupted: true`. Conversations are kept |
| `node.answer(id, response)` | Answer an interaction |
| `node.command(name, params)` | Run a command a feature or a tool family offers, such as `"compact"` or `"permission-mode"`; [Commands](#commands) lists them all, with their parameters and what each resolves with |
| `node.holdSchedules(held)` | With `true`, the node takes no [scheduled task](#schedules) for now, as a paused client wants: what comes due for its session waits, and no `schedule-due` event is emitted for it; with `false`, what came due meanwhile is delivered. Returns `{ held }` |
| `node.agents()` | The agents alive now: `[{ session, parent, name, agentId, status, model }]` |
| `node.events()` | An async iterator over every event from now on |
| `node.on(type, listener)` | Listen to one event type; returns a function that stops listening |
| `node.status` | `"idle"`, `"working"`, `"waiting"` (on an interaction), or `"closed"` |
| `node.close()` | End the runtime. Safe to call twice |

### Answer

```js
{ text, error: false, stopped: false, interrupted: false, reason: "completed", session: "<id>", usage: { input, output, cached }, cost: null }
```

`usage` sums what the runtime counted of the turn's requests. `cost` is what the [cost-accounting](#cost) feature recorded of the turn, or `null` without it.

`reason` is how the turn ended: `completed`, `stopped`, `interrupted`, `max-tokens`, `blocked`, `superseded` (a newer message replaced the turn), `tool-limit-no-answer` (the step limit ended the turn while the model still asked for tools), `removed` (the message was taken out of the queue and never ran), or `error`. With `error: true`, `text` says what went wrong in words a user can act on.

### Events

Every event is `{ type, at, … }`.

| Type | Fields | When |
|---|---|---|
| `status` | `status` | The node's status changes |
| `session` | `session`, `event` | The runtime appended an entry to a session log. `event` is DeepSeek Harness's `{ type, seq, time, data }`, unchanged. Subagents' entries come too |
| `stream` | `session`, `turn`, `step`, `kind`, `text`, `tool` | A model is writing: `kind` is `start`, `reasoning`, `text`, `tool`, or `end` |
| `agent` | `session`, `parent`, `name`, `agentId`, `change` | An agent started or finished |
| `interaction` | `id`, `kind`, `session`, … | The runtime needs an answer. `kind` is `approval` (fields [below](#approvals)), `question` (`questions`), or `tool` (a call to a [client tool](#client-tools)) |
| `interaction-closed` | `id`, `outcome` | An interaction was answered, expired, or was cancelled. An approval's `outcome` is `allowed`, `rejected`, `expired`, or `cancelled` |
| `show` | `session`, `what`, … | A tool wants the client to show something: `html`, `chart`, `file` ([below](#show-events)) |
| `notice` | `level`, `text`, `feature` | Something the user should know that is not an answer. `level` is `info`, `warn`, or `error`; `feature` the id of the feature or tool family's policy that speaks, or `null` for the engine's own: the compile notes (`node.notes`, once each when the node opens), a sentence the gateway's transforms noted about a request (once per text), and `The runtime's bridge connection closed.` |
| `feature` | `feature`, `name`, `data` | A feature tells the client something of its own: `name` says what, `data` holds its fields ([below](#feature-events)) |
| `lead-session` | `session`, `previous` | The lead moved to another session, such as the branch a [revert](#file-history) made; `node.session` is now `session` |
| `closed` | `reason`, `text` | The node ended: `reason` is `closed` (`node.close()`) or `runtime-exited` (the child stopped; `text` says why). Pending sends resolve first, with `error: true`, and open interactions close as `cancelled` |

#### Feature events

A `feature` event carries what one feature emits beyond notices and shows. A client that does not know a `name` may ignore it.

| `name` | `feature` | `data` | When |
|---|---|---|---|
| `plan-handover` | `plan-mode` | `session`, `file` (the plan file), `text` (the hand-over: the plan file, then the open todos) | The user answered the plan review of `exit_plan_mode` with "Start new session"; the client opens a new session with `text` ([plan-mode](../features/plan-mode/README.md)) |
| `research` | `deep-research-mode` | `session`, `run`, `phase`, and the phase's fields | Each phase of a deep research run: `started` (`question`), `planning`, `planned` and `approved` (`plan`), `step`, `step-completed`, `step-failed` (`position`, `action`, `title`, `input`, `sourceCount`), `synthesis`, `finished` (`status`, `text`, `sources`) ([deep-research-mode](../features/deep-research-mode/README.md)) |
| `memory-omitted` | `memory` | `session`, `omitted` | The number of saved facts left out of an agent's context for its budget changed ([memory](../features/memory/README.md)) |
| `memory-digest` | `memory` | `session`, `key` | In `digest` mode, a digest of the agent's turn was saved under `key` |
| `subagent-waiting` | `subagents` | `session` (the caller's), `name`, `agentId`, `label`, `change` | A launch or a continuation waits for a free place because its swarm runs as many subagents as may run at once (`change`: `waiting`), then got one and starts (`started`), or was cancelled before it started (`cancelled`) ([subagents](../features/subagents/README.md)) |

#### Channels and order

Events reach the host from the runtime by two channels ([architecture.md](architecture.md#three-channels)), and the host adds its own:

| Channel | Carries |
|---|---|
| DeepSeek Harness's SDK protocol | `session` events, the end of each turn (which resolves `node.send`), questions, and approvals when the approval-flow feature is not mounted |
| The bridge | `stream`, `agent`, `notice`, `show`, and `feature` events; approvals under the approval-flow feature; client tool calls; `lead-session` |
| The host itself | `status`, `interaction`, `interaction-closed`, `closed`, and the engine's notices |

Each channel keeps its own order, and `node.events()` gives events in the order the host received them. Between channels there is no order: a `notice`, `stream`, or `feature` event a feature emitted during a turn may arrive after that turn's answer resolved, and a `session` entry may arrive before the `stream` deltas of the same text. A client that ties them together does so by `session` and `turn`, not by arrival.

### Show events

A tool that shows something to the person emits `show`; the engine draws nothing itself. A tool the client must draw (`chart`, `render_html`) is offered only when the client's `shows` names its kind.

| `what` | Fields | From |
|---|---|---|
| `file` | `files`: `[{ path, mediaType, description, size }]`: `path` absolute; `mediaType` as the tool knows it, else guessed from the name (`application/octet-stream` when the name says nothing); `description` a string or `null`; `size` in bytes, or `null` when the file cannot be read | `present` (the deliverables, with their descriptions), `python` (the files a run created or changed), and the media tools (what they saved, the prompt as the description) |
| `chart` | `call` (the tool call's id), `library: "chart.js@4"`, `title`, `description` (or `null`), `spec`: a Chart.js v4 configuration as an object | `chart` |
| `html` | `call`, `title` (or `null`), `html`: a whole HTML document, `sandbox: "allow-scripts"`, `network`: whether its code reaches the network or navigates away | `render_html` |

**Draw a page sandboxed.** The `html` of a `render_html` event is code a model wrote. Draw it only in an `<iframe sandbox="allow-scripts">` from `srcdoc`, never with `allow-same-origin`, never into the client's own page: in its own opaque origin, the page has no access to the page around it, its storage, its cookies, or its session. When `network` is true, a client may also ask the person first, or block the frame's requests with a content security policy. A chart's `spec` is data: give it to Chart.js as a configuration; it holds no functions.

### Interactions

```js
node.on("interaction", (request) => {
  if (request.kind === "approval") node.answer(request.id, { choice: "once" });      // one of request.choices, with `feedback` when request.feedback
  if (request.kind === "question") node.answer(request.id, { answers: [{ id: request.questions[0].id, selected: ["Yes"] }] });
});
```

An interaction the client did not declare it can answer never arrives: the runtime is refused at once. An interaction left unanswered expires after the time its feature sets, and the agent is told.

#### Approvals

An approval asks whether one tool call may run. Its fields:

| Field | Meaning |
|---|---|
| `session`, `parent`, `agent` | The asking agent's session, its parent's session (`null` for the lead), and its agent id (`null` when unknown) |
| `tool`, `call` | The tool's id and the call's id |
| `reason` | A sentence saying why it asks, or `null` |
| `permission`, `patterns` | The permission the asking rule names (a tool id, `edit`, `bash`, `external_directory`…) and what the call names under it: paths relative to the folder, addresses, or a command's whole text. `null` and `[]` when the rule said nothing |
| `always`, `lasts` | What an `always` answer saves (patterns under `permission`) and how long it lasts: `once`, `turn`, `environment` (every node in this folder), or `engine` (every node of this engine). `[]` and `null` when `always` is not offered |
| `choices` | The answers offered, in order: `once`, `always`, `allow-rest-full` (every call until the agent's turn ends), and `reject`, always last |
| `feedback` | Whether a rejection may carry `feedback`, a sentence the model reads |
| `expiresAt` | When it expires unanswered, as an ISO time; `null` for never |

The answer is `{ choice, feedback?, lasts? }`: `choice` one of `choices`; `feedback` with `reject` when offered; `lasts` with `always`, to keep it for another of the four times. An answer the approval does not offer, or a second answer, is refused with `INVALID_REQUEST`. The approval-flow feature chooses the answers offered, how long they last, and when the approval expires; without it, an approval offers `once` and `reject`, with no feedback, and never expires. With its `approvalsDecidedBy` at `agents`, no approval comes to any client: the agents decide, and each decision is a `notice`. A client that does not answer approvals gets none: the call is refused, and the model is told nobody can approve it, unless the feature lets it run.

## Commands

`node.command(name, params)` sends a command to the runtime, where the feature or tool family that registered it answers; it resolves with that answer. A command whose feature is not mounted (or whose tools no agent has) does not exist in that node. Most act on one live agent, named by `session`: the lead's is `node.session`, a subagent's comes in its `agent` event.

| Command | Offered by | Params | Resolves with |
|---|---|---|---|
| `queue` | [turn-lifecycle](../features/turn-lifecycle/README.md) | `{ session }` | `{ queue: [{ id, list, text, source }] }`: the agent's waiting messages, those for its next step (`list: "next-step"`) first, then those for its next turn |
| `unqueue` | turn-lifecycle | `{ session, id }` | `{ removed }`: the message never runs; its send resolves with `reason: "removed"` |
| `promote` | turn-lifecycle | `{ session, id }` | `{ promoted }`: a message waiting for the next turn is steered into the current one, or wakes an idle agent; `false` when no such message waits |
| `compact` | [compaction-triggers](../features/compaction-triggers/README.md) | `{ session }` | `{ compacted, strategy, before, after, error? }`, once one compaction ran: now when the agent is idle, else when its turn ends. `before` and `after` are the context's measure in tokens |
| `plan-mode` | [plan-mode](../features/plan-mode/README.md) | `{ session, active, text? }` | `{ session, active, text }`: plan mode turned on or off, `text` the sentence for the user (`Plan mode on.`); a given `text` starts the agent's next turn. `REFUSED` when the agent's `planMode` is off |
| `goal` | [goal-mode](../features/goal-mode/README.md) | `{ session, action, objective? }`, `action` one of `show` (the default), `create`, `edit`, `pause`, `resume`, `clear` | `{ ok, text, goal }`: `text` the sentence for the user, `goal` `{ id, revision, objective, phase, roundsStarted, maxGoalRounds, … }` or `null`; an action the goal's state does not allow resolves with `ok: false`. `REFUSED` when the agent's `goals` is off |
| `permission-mode` | [permission-modes](../features/permission-modes/README.md) | `{ session, mode }`, `mode` one of `read-only`, `ask`, `auto`, `rules`, `off`, `full` | `{ session, mode }`: the session runs under `mode` from its next tool call, and still after it is continued. `REFUSED` when `sessionModeOverride` is off |
| `working-directory` | [project-workspace](../features/project-workspace/README.md) | `{ session, path? }` | `{ session, directory }` ([below](#working-directory)) |
| `file-changes`, `file-diff`, `file-revert` | [file-history-revert](../features/file-history-revert/README.md) | [below](#file-history) | [below](#file-history) |
| `cost` | [cost-accounting](../features/cost-accounting/README.md) | none | `{ node, sessions }` ([below](#cost)) |
| `commands` | [skills](../features/skills/README.md) | none | `{ commands: [{ name, kind, usage, description }] }`: what a user may type after `/` ([below](#slash-commands)) |
| `research` | the [research](../tools/research/README.md) family, for an agent offered `deep_research` | `{ session, question }` | `{ started, busy }`: a deep research run started, or one of the agent's is already under way; its progress comes as `research` [feature events](#feature-events). `UNAVAILABLE` when the agent is not offered `deep_research` |
| `computer-use` | the [computer](../tools/computer/README.md) family, when some agent has `computer` | `{ resume: true }`, `{ revoke: true }`, or `{}` | `{ resumed }`: every session the user stopped by moving the pointer into a screen corner may use the computer again; `{ revoked }`: every session's go-ahead is withdrawn and running calls end between two inputs; `{ available: true }` with neither |

The engine sends two commands itself, which a client does not: `scheduling-fire`, which delivers a [scheduled task](#schedules) to the node holding its session, and `session-import`, which `engine.importSession` runs in a short-lived node. Three are for tests only, and their modules' READMEs describe them: `computer-stand-in` (the computer family's stand-in desktop), and the end-to-end fixtures `tool-timing` (tool-call-parallelism) and `auxiliary-route` (auxiliary-model).

A command that fails rejects with an `EngineError` whose `code` says why, and whose `message` is its feature's:

| `code` | When |
|---|---|
| `UNKNOWN_COMMAND` | No feature or family of this node offers the command |
| `UNKNOWN_SESSION` | No live agent of this node holds `session` |
| `INVALID_REQUEST` | The params are not what the command takes |
| `REFUSED` | The harness's options do not allow it, such as `permission-mode` with `sessionModeOverride` off, or a folder outside the environment for `working-directory` |
| `BUSY` | It cannot run while an agent works, such as `file-revert` |
| `UNAVAILABLE` | The agent lacks what the command needs, such as `research` without `deep_research` |
| `FAILED` | The command failed for another reason; `message` says which |

`node.command` on a closed node throws an `EngineError` with `NODE_CLOSED`.

## Working directory

With the `project-workspace` feature mounted, `node.command("working-directory", { session, path })` reads or moves one session's working directory, where its tools resolve relative paths. Without `path` it resolves with `{ session, directory }`, the current one. With `path` (absolute, or relative to the current directory) it moves the session there and resolves with the new real path; the model is told of the change. A folder outside the environment, one reached through a link that leads out, or one that does not exist is refused with an error whose `code` is `REFUSED`, and the session stays where it was; a session no live agent holds is `UNKNOWN_SESSION`.

## File history

With the `file-history-revert` feature mounted (its `fileHistory` option not `off`), the engine records what the agents' tools change in the environment, turn by turn, outside the folder. Each command names the lead's session (`node.session`); a turn is its number, from 1.

| Command | Params | Resolves with |
|---|---|---|
| `file-changes` | `{ session }` | `{ session, mode, turns, external, reverts }`: `turns` is `[{ turn, files: [{ path, status, added, removed, agents }] }]`, `status` one of `added`, `modified`, `deleted`, `untracked` (over the size limit: no counts, no diff); `external` the changes found when no agent was writing, `[{ at, files: [{ path, status }] }]`; `reverts` `[{ id, at, files }]` |
| `file-diff` | `{ session, turn, path? }` | `{ session, turn, files }`: the turn's files as above, each with `diff`, a unified diff (cut at 256 KiB; `null` for binary or untracked content) |
| `file-revert` | `{ session, turn, dryRun?, force? }`, or `{ undo, dryRun?, force? }` | `{ id, dryRun, session, previous, restored, recreated, deleted, conflicts, untracked, errors }`: the files put back as they were before `turn` (or before the revert `undo` names). A file someone changed after the agents' last change of it is a conflict, left alone unless `force`. Unless `dryRun` or `undo`, the conversation branches: `session` is a new session holding the turns before `turn`, the lead moves there (a `lead-session` event), and `previous` is unchanged. `id` names the revert for a later `undo` |

`file-revert` is refused with `BUSY` while any agent works or a tool call runs, and with `REFUSED` when the harness's `revert` option is off.

## MCP servers

A definition declares its MCP servers in `mcpServers`, and each agent names the servers whose tools it is given in its own `mcpServers` ([definition](../definition/README.md#the-rules)); the `mcp` feature starts them. A server's secrets are not part of the definition: give them to `engine.open` beside the providers' keys, under `mcp:<name>`.

```js
const node = await engine.open({
  definition,               // mcpServers: [{ name: "github", transport: "http", url: "https://…/mcp" }, { name: "files", transport: "stdio", command: "npx", args: ["…"] }]
  environment: { folder: "/work/site" },
  secrets: { openrouter: "sk-…", "mcp:github": { headers: { Authorization: "Bearer …" } }, "mcp:files": { env: { FILES_TOKEN: "…" } } },
});
```

`headers` go with every request to a remote server; `env` is set in a local server's environment. The runtime asks the host for them when it starts the server, over the bridge: they never reach a file, the runtime's own environment, or the definition. A server that cannot be reached is named in a `notice` at the node's first model request, and its agents run without its tools.

## Client tools

A client may run tools itself. It declares them when it opens the node, and the `client-tools` feature offers them to the model beside the engine's:

```js
const node = await engine.open({
  definition, environment,
  client: { tools: [{ name: "get_location", description: "Get the user's location.", parameters: { type: "object", properties: {} }, agents: ["lead"] }] },
});
node.on("interaction", (request) => {
  if (request.kind === "tool") node.answer(request.id, { text: "Paris" });   // { text, error: true } when it failed; finalAnswer: true to end the agent's tool use
});
```

| Field of a tool | Meaning |
|---|---|
| `name` | 1 to 64 letters, digits, `-`, `_`. A name the engine's tools use (any tool of its families, `run_code`, `mcp__…`) is not offered, and a note says so |
| `description` | What the model reads |
| `parameters` | A JSON schema of type `object`; none by default |
| `agents` | The ids of the agents offered the tool; the lead by default |

A call becomes an `interaction` of kind `tool`, with `session`, `tool`, `call` (the call's id), `arguments`, and `expiresAt`. The answer is `{ text, error?, finalAnswer? }`; a second answer is refused with `INVALID_REQUEST`. `finalAnswer: true` says that the agent's use of tools is over for this turn: under `round-trip`, once every call of the step is answered, the agent's next request is the step-limit feature's final pass, its answer without tools ([client-tools](../features/client-tools/README.md#how-to-use-it)); a value that is not a boolean is refused with `INVALID_REQUEST`. How the call waits is the feature's `clientToolMode`: under `round-trip` the agent waits for the answer, which becomes the tool's result, until `clientToolTimeoutSeconds` (the interaction then closes as `expired` and the model reads that the client did not answer); under `end-turn` the turn ends at once (`expiresAt` is `null`), and the answer, given whenever the client is ready, reaches the agent with its next message as `The client ran <tool> (call <id>) and returned:` and the text. Under `off`, no client tool is offered.

## Schedules

The tasks agents schedule with the schedule tools (the `scheduling` feature) belong to the engine: they are kept in its home and outlive nodes and the engine itself.

| Member | Meaning |
|---|---|
| `engine.schedules()` | Every task: `{ id, title, prompt, rrule, target, status, node, session, scheduledAt, createdAt, updatedAt, due, running, lastDelivery, history }`. `status` is `active`, `paused`, or `ended`; `due` the occurrences waiting to be delivered; `history` the last runs, each `{ scheduledAt, deliveredAt, status }` with `status` `completed`, `stopped`, `timeout`, `failed`, `interrupted`, `handed`, or the turn's end |
| `engine.cancelSchedule(id)` | `{ cancelled }`: the task is removed and never fires again; a run already delivered goes on |
| `engine.on(type, listener)` | Listen to one of the engine's events; returns a function that stops listening |

When a task comes due and an open node holds its session, the engine delivers it to that node as a turn of its own. A node whose client holds its deliveries (`node.holdSchedules(true)`) keeps what comes due until the client releases it. Otherwise it emits one event per occurrence, and the client decides whether to open the session; opening it (`engine.open({ session })`) delivers what is due.

| Engine event | Fields | When |
|---|---|---|
| `schedule-due` | `schedule`, `node`, `session`, `scheduledAt`, `text` | An occurrence is due and no open node holds its session (`session` is the one to open), or the task targets a new session (`session: null`: the client opens one and sends `text`) |
| `schedule-run` | `schedule` (its id), `session`, `scheduledAt`, `deliveredAt`, `status` | A delivered run ended, was stopped at its time limit (`timeout`), or could not be delivered (`failed`) |

## Pull requests

The internal pull requests agents make with the pull-requests tools belong to the engine's host, which keeps their records as files a client may read; the engine has no member for them. Where they are is the `pull-requests` feature's `pullRequestsFolder` (`<home>/pull-requests` by default): one folder per repository, named after the repository's folder (`LittleWhale`, then `LittleWhale-2` for another repository of the same name), with a `repository.json` (`{ path, lastNumber }`). Each pull request is two files: `<NNNN>-<slug>.md`, whose front matter holds `number`, `title`, `state` (`open`, `merged`, or `closed`), `branch`, `base`, `baseCommit`, `commit`, `repository`, `author`, `createdAt`, `updatedAt`, `files`, `additions`, and `deletions`, each value written as JSON, then `# <title>`, the description, and `## Files`; and `<NNNN>-<slug>.diff`, the commit's patch, cut at 2 MiB. A record is never overwritten; only its `state` and `updatedAt` change, when the tools list, read, or start pull requests, or create one under the feature's `maxOpen`, and git says it was merged or its branch is gone. The records in state `open` are what `maxOpen` counts: with that many, the host refuses a new number (`TOO_MANY_OPEN`). A record that lacks one of these fields, or holds one of the wrong type, is not listed. Numbers and the lock are kept by one engine's host: two engines sharing a records folder could give a number twice. The branch itself is in the repository: the `upstream` the feature names, or the working folder's own. [docs/pull-requests.md](../../docs/pull-requests.md) says how a person reviews and merges one.

## Sessions

Every agent's conversation is a session: an append-only log DeepSeek Harness keeps in the engine's home, `<home>/dsh/sessions/`, one per lead and one per subagent. A node continues its lead's with `engine.open({ session })`; a session a node holds open (in this engine or another process) cannot be continued elsewhere (`SESSION_UNAVAILABLE`). The engine reads the logs itself, with no node open:

| Member | Resolves with |
|---|---|
| `engine.sessions({ folder? })` | The sessions, newest first, all of them or those of one environment folder: `{ id, folder, parent, subagent, createdAt, updatedAt, title, turns, cost, forkedFrom, open }`. `title` is the latest the session-titles feature gave it, or `null`; `turns` and `cost` are the session's own: `cost` the cost-accounting feature's totals of its log ([below](#cost)), or `null`, and for a branch neither counts the prefix it copied; `forkedFrom` the session a branch made by `engine.open` with `fork` was branched from, kept in its log, or `null`; `open` whether a node of this engine holds it or the tree it belongs to; `updatedAt` when its log last changed |
| `engine.session(id)` | One session as `sessions` gives it, with `children` (its subagents' session ids) and `events`, its whole log as the `session` event carries entries. `SESSION_UNAVAILABLE` when there is none |
| `engine.removeSession(id)` | `{ removed }`: the session and every session below it are deleted. A session a node of this engine holds, or one of its tree, is refused with `SESSION_UNAVAILABLE` |
| `engine.sweepSessions({ olderThanDays, folder? })` | `{ removed, kept }`: the sessions idle longer than `olderThanDays`, with their trees, are deleted; a tree is as fresh as its freshest session, and `kept` names idle sessions a node of this engine holds |
| `engine.importSession({ definition, environment, transcript, secrets? })` | `{ session, format, messages, dropped }`: a Claude Code or Codex JSONL `transcript` written as a new session of the definition's lead in the environment's folder, which `engine.open({ session })` continues. `format` is `claude` or `codex`, `messages` how many messages it holds, `dropped` what could not be kept and why (reasoning, images). Refused with `INVALID_REQUEST` unless the definition mounts the session-store feature with `transcriptImport` on, and when the transcript cannot be read |

**A branch of a saved session.** `engine.open({ session, fork: true })` opens the node on a new session, whose id is `node.session`, and `node.forkedFrom` names the saved one. The new session starts with a copy of the saved session's log up to its last completed turn: the last `turn/end` and the entries after it that belong to no turn (a turn under way is left out). It is kept under the new node's environment folder, so a session saved for one folder can be branched for another; when the folders differ, the model reads with its next message that the working directory is the new one. Nothing the branch does changes the saved session, whose log is only read, and two branches of one session do not see each other. The branch's log records where it came from, right after the copied prefix, so `engine.sessions` and `engine.session` give it as `forkedFrom` after the node has closed. The saved session may be open in another node: it is read as far as its log is written, and DeepSeek Harness writes each batch within 200 ms of its events. Limits: the branch copies the lead's log only, so a subagent the saved conversation launched is not copied, and continuing it from the branch (by its `task_id`) is refused as an unknown task, though the copied conversation still shows that task; the branch counts against the swarm's limit in all only the launches made after its fork, and the saved conversation's subagent names stay taken; the branch keeps the system message the saved session recorded, as a continued session does; `turns` and `cost` in `engine.sessions` count only the branch's own, as does each answer's `cost`, but the live totals of `node.command("cost")` fold its whole log, the copied prefix with them; and forking only reads the saved session, so it does not keep it from the session-store feature's `retentionDays` sweep, which keeps only the session the opening node names: a client that branches a session for weeks keeps it with no retention on its folder, or sweeps with `engine.sweepSessions` itself.

With the session-store feature's `retentionDays`, opening a node first sweeps its environment folder's sessions idle past that many days, except the one it continues.

## Cost

With the `cost-accounting` feature mounted, every model request of every agent is recorded in its session's log as a `plugin:littlewhale/cost-accounting` entry of `kind: "request"`, before the answer it counts: `{ turn, step, purpose, provider, model, tokens, counted, cost, costFrom }`. `tokens` is `{ input, cacheRead, cacheWrite, output, reasoning }`: input without cached tokens, output without reasoning. `counted` says where the tokens come from:

| `counted` | When |
|---|---|
| `provider` | The provider reported its usage (OpenAI's, Anthropic's, or Gemini's format, as the gateway read it) |
| `runtime` | The provider's report could not be read, and DeepSeek Harness's adapter counted the request (a format the gateway does not parse) |
| `estimate` | Nobody counted it: the token-budget feature's estimate of the prompt and the answer, when that feature is mounted |
| `none` | Nobody counted it and nothing estimated it: every count is 0 |

`cost` is in US dollars: the provider's own figure when it reports one (`costFrom: "provider"`, such as OpenRouter's), else the tokens at the model's price (`definition`: the model's `price` in the definition; `catalog`: the runtime's bundled model catalog), else 0 with `costFrom: "unpriced"`. Under `costAccounting: "tokens"`, `cost` and `costFrom` are `null`. A request that names a `purpose`, such as a title or a summary, is recorded too.

When a subagent's turn ends, what it and its own subagents used since it last ended is recorded in its parent's log (`kind: "child"`, `{ child, added, inParent }`); `inParent` is the feature's `childCostToParent`.

Totals are `{ requests, tokens, cost, unpriced, estimated }`: `unpriced` names each unpriced `provider/model`, `estimated` counts requests counted by `estimate` or `none`.

| Where | What |
|---|---|
| `answer.cost` | The turn's totals: the lead's requests, and what its subagents carried into it under `childCostToParent`; with `own` (the lead's requests) and `children` (by subagent session) |
| `node.command("cost")` | `{ node, sessions }`: `node` the totals of everything the node's live agents and their subagents used; `sessions` each live agent's `{ session, parent, own, children, total, all }` (`total` with what was carried into it, `all` with every subagent's) |
| `engine.sessions()`, `engine.session(id)` | Each session's `cost`: its totals, with `own` and `all` |

## Slash commands

A user's command is an ordinary message: `node.send({ text: "/compact" })`. With the `skills` feature mounted, a message whose text starts with `/name` (a lowercase name, then the end or a space) is read before the model sees it:

| Message | Effect |
|---|---|
| `/compact` | Runs `node.command("compact")` once the turn ends; no model request, nothing enters the history |
| `/plan [text]`, `/plan off` | Runs `"plan-mode"`, active with the text as the next message, or inactive |
| `/goal`, `/goal pause` \| `resume` \| `clear`, `/goal <objective>` | Runs `"goal"`: shows, changes, or creates the goal |
| `/permission <mode>` | Runs `"permission-mode"` with that mode |
| `/name args`, a command file `name.md` in a command folder | The file's text, its arguments put in, is the message the model reads |
| `/name`, a skill | The skill's instructions join the turn after the message |

`node.command("commands")` lists what a user may type, for a client's menu: `{ commands: [{ name, kind, usage, description }] }`, `kind` being `control` (the control commands this node answers), `file` (the command files of the harness's folders, when `templateCommands` is on), or `skill` (when `skillsAsCommands` is on), in the order a `/name` is read, each name once.

A control command (the first four) whose feature is not mounted is no command. The answer to a control command's send has no text; its outcome comes as a `notice` with `feature: "skills"`, such as `Plan mode on.` or `/permission failed: …`. Any other `/name` reaches the model as written. Which folders hold command files, and whether command files and skills answer commands, are the feature's options ([features/skills](../features/skills/README.md)).

## Services

A definition's `services` name the models that do not chat, which some tools need: `{ "<service id>": { providerId, modelId, …settings } }` ([concepts.md](concepts.md#services)). `engine.services()` lists the ids a definition may use, each `{ id, title, summary }`: `embeddings`, `image`, `video`, `speech`, and `transcription`. A service's provider is one of the definition's providers, and its key is given to `engine.open` in `secrets` like any other: the runtime reaches the service through the gateway, and the key stays on the host side. A tool that needs a service the definition does not name is not offered, and `node.notes` says so; [tools.md](tools.md) says which tool needs which.

## Errors

Every error the engine throws is an `EngineError` (exported by `engine/index.mjs`) with a `code`, a `message` for a person, and the fields its code names. A failure inside a turn is not thrown: it is an answer with `error: true`. A [command](#commands) that fails rejects with the `code` its feature gives, listed there.

| `code` | Fields | Thrown when |
|---|---|---|
| `DEFINITION_INVALID` | `problems`: `[{ path, message }]` | `engine.open` or `engine.importSession` got a definition with problems, or no absolute `environment.folder` |
| `RUNTIME_UNAVAILABLE` | | `createEngine` found DeepSeek Harness not built (the message gives the command that builds it), or `engine.open` could not prepare or start the child |
| `RUNTIME_UNHEALTHY` | `rows`: `[{ id, error }]` | A row failed to load, or the runtime did not report healthy in time |
| `SESSION_UNAVAILABLE` | | The session to continue, read, or remove does not exist, or a node holds it |
| `NODE_CLOSED` | | `node.send`, `steer`, `stop`, `interrupt`, or `command` on a closed node |
| `INVALID_REQUEST` | | A call the engine cannot take as given: `createEngine` without `home`; `engine.open` on a closed engine, with a malformed or taken `id`, a `session` that is not a string or is longer than 200 characters, a `fork` that is not a boolean, or `fork` without `session`; `node.send` without text, images, or files, or with a malformed file; `node.steer` without text; `node.answer` for no waiting interaction, or with an answer the interaction does not take; `engine.sessions` or `engine.sweepSessions` with a relative `folder`, or the latter without a positive `olderThanDays`; `engine.importSession` when the harness does not import transcripts or the transcript cannot be read |
