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
| `home` | Folder the engine keeps its state in: sessions, node folders, the swarm memories. Required |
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
| `engine.tools()` | The tool families and their tools, each with what it needs |
| `engine.schedules()`, `engine.cancelSchedule(id)`, `engine.on(type, listener)` | The engine's [schedules](#schedules) and its own events |
| `engine.close()` | Close every node and the gateway |

## `engine.open(request)`

| Field | Meaning |
|---|---|
| `definition` | The harness to run ([concepts.md](concepts.md)). Required |
| `environment.folder` | The only folder the node's agents may read and write. Created when missing. Required |
| `secrets` | `{ "<provider id>": "<api key>" }`. Kept on the host side |
| `id` | The node's id, a short name unique in this engine. Default: a new one |
| `session` | The id of a session this definition's lead agent ran before, to continue it |
| `client` | What the client can do: `{ questions: true, approvals: true, shows: ["html", "chart", "file"] }`. Default: none of them |
| `context` | Text given to the lead agent with its first message and never shown as the user's |

Resolves with a node once the runtime reports healthy. Rejects with an `EngineError` whose `code` says why:

| Code | When |
|---|---|
| `DEFINITION_INVALID` | The definition has problems; `error.problems` lists them all |
| `RUNTIME_UNAVAILABLE` | DeepSeek Harness is not built, or the child did not start |
| `RUNTIME_UNHEALTHY` | A row failed to load; `error.rows` names each with its reason |
| `SESSION_UNAVAILABLE` | The session to continue does not exist or is open elsewhere |

## Node

| Member | Meaning |
|---|---|
| `node.id`, `node.session` | The node's id; the lead agent's session id |
| `node.notes` | Sentences for the user from compiling the definition |
| `node.send({ text, images, files })` | Give the lead agent a message. `images` are `{ data, mimeType, name? }` (base64); `files` are `{ name, text }`, a file's text (turning a document into text is the client's job), each sent as `<attachment name=NAME>` … `</attachment>`, which the `attachments-in-context` feature delivers as its options say. Resolves with the answer of the turn that took the message up. What a message sent while the lead works does (joins its turn, waits for the next one, or replaces it) is the `turn-lifecycle` feature's `incomingMessages` option; messages joined into one turn get that turn's answer |
| `node.steer(target, text)` | A working agent reads `text` at its next step. `target` is a session id, or `"lead"`. Resolves `false` when that agent is not working |
| `node.stop(target)` | Stop what one agent is doing. Stopping the lead ends the turn; its answer has `stopped: true`. A stop sent before the runtime received the lead's message stops that message's turn. Whether the agent's queued messages and background jobs survive is the `turn-lifecycle` feature's choice |
| `node.interrupt()` | Stop every agent and drop every queued message. Pending `send`s resolve with `interrupted: true`. Conversations are kept |
| `node.answer(id, response)` | Answer an interaction |
| `node.command(name, params)` | A command a feature offers, such as `"compact"`, or `"permission-mode"` with `{ session, mode }` to change a live session's permission mode (`read-only`, `ask`, `auto`, `rules`, `off`, `full`); `"plan-mode"` and `"goal"` are the plan-mode and goal-mode features' |
| `node.agents()` | The agents alive now: `[{ session, parent, name, agentId, status, model }]` |
| `node.events()` | An async iterator over every event from now on |
| `node.on(type, listener)` | Listen to one event type; returns a function that stops listening |
| `node.status` | `"idle"`, `"working"`, `"waiting"` (on an interaction), or `"closed"` |
| `node.close()` | End the runtime. Safe to call twice |

### Answer

```js
{ text, error: false, stopped: false, interrupted: false, reason: "completed", session: "<id>", usage: { input, output, cached } }
```

`reason` is how the turn ended: `completed`, `stopped`, `interrupted`, `max-tokens`, `blocked`, `superseded` (a newer message replaced the turn), `tool-limit-no-answer` (the step limit ended the turn while the model still asked for tools), `removed` (the message was taken out of the queue and never ran), or `error`. With `error: true`, `text` says what went wrong in words a user can act on.

### Events

Every event is `{ type, at, … }`.

| Type | Fields | When |
|---|---|---|
| `status` | `status` | The node's status changes |
| `session` | `session`, `event` | The runtime appended an entry to a session log. `event` is DeepSeek Harness's `{ type, seq, time, data }`, unchanged. Subagents' entries come too |
| `stream` | `session`, `turn`, `step`, `kind`, `text`, `tool` | A model is writing: `kind` is `start`, `reasoning`, `text`, `tool`, or `end` |
| `agent` | `session`, `parent`, `name`, `agentId`, `change` | An agent started or finished |
| `interaction` | `id`, `kind`, `session`, … | The runtime needs an answer. `kind` is `approval` (fields [below](#approvals)) or `question` (`questions`) |
| `interaction-closed` | `id`, `outcome` | An interaction was answered, expired, or was cancelled. An approval's `outcome` is `allowed`, `rejected`, `expired`, or `cancelled` |
| `show` | `session`, `what`, … | A tool wants the client to show something: `html`, `chart`, `file` |
| `notice` | `level`, `text`, `feature` | Something the user should know that is not an answer; a sentence the gateway's transforms noted about a request comes once per text, with `feature: null` |
| `closed` | `reason` | The node ended |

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

The answer is `{ choice, feedback?, lasts? }`: `choice` one of `choices`; `feedback` with `reject` when offered; `lasts` with `always`, to keep it for another of the four times. An answer the approval does not offer, or a second answer, is refused with `INVALID_REQUEST`. The approval-flow feature chooses the answers offered, how long they last, and when the approval expires; without it, an approval offers `once` and `reject`, with no feedback, and never expires. A client that does not answer approvals gets none: the call is refused, and the model is told nobody can approve it, unless the feature lets it run.

## Schedules

The tasks agents schedule with the schedule tools (the `scheduling` feature) belong to the engine: they are kept in its home and outlive nodes and the engine itself.

| Member | Meaning |
|---|---|
| `engine.schedules()` | Every task: `{ id, title, prompt, rrule, target, status, node, session, scheduledAt, createdAt, updatedAt, due, running, lastDelivery, history }`. `status` is `active`, `paused`, or `ended`; `due` the occurrences waiting to be delivered; `history` the last runs, each `{ scheduledAt, deliveredAt, status }` with `status` `completed`, `stopped`, `timeout`, `failed`, `interrupted`, `handed`, or the turn's end |
| `engine.cancelSchedule(id)` | `{ cancelled }`: the task is removed and never fires again; a run already delivered goes on |
| `engine.on(type, listener)` | Listen to one of the engine's events; returns a function that stops listening |

When a task comes due and an open node holds its session, the engine delivers it to that node as a turn of its own. Otherwise it emits one event per occurrence, and the client decides whether to open the session; opening it (`engine.open({ session })`) delivers what is due.

| Engine event | Fields | When |
|---|---|---|
| `schedule-due` | `schedule`, `node`, `session`, `scheduledAt`, `text` | An occurrence is due and no open node holds its session (`session` is the one to open), or the task targets a new session (`session: null`: the client opens one and sends `text`) |
| `schedule-run` | `schedule` (its id), `session`, `scheduledAt`, `deliveredAt`, `status` | A delivered run ended, was stopped at its time limit (`timeout`), or could not be delivered (`failed`) |

## Errors

Every error the engine throws is an `EngineError` with a `code`, a `message` for a person, and fields named in the tables above. A failure inside a turn is not thrown: it is an answer with `error: true`.
