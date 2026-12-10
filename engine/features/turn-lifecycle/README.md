# turn-lifecycle

## What it does

Decides what a message sent while an agent works does, what stopping an agent keeps, whether a new message dismisses an open question, and whether an agent continued after its runtime died is told so. A turn itself runs as DeepSeek Harness's agent loop runs it: an answer without tool calls ends it, an answer that finishes for tool calls but holds none ends it too, and tool calls in an answer that finishes with `stop` still run.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `incomingMessages` | `next-step` \| `next-turn` \| `supersede` | `next-step` | `next-turn` | `supersede` | `next-turn` |
| `resumeNotice` | toggle | on | off | on | off |
| `promptDismissesQuestion` | toggle | on | off | on | off |
| `cancelKeepsQueue` | toggle | on | off | off | off |
| `cancelStopsJobs` | toggle | on | off | on | on |

```js
options: { "turn-lifecycle": { incomingMessages: "next-turn", cancelKeepsQueue: false } }
```

- **`incomingMessages`** applies to the user's own messages (`node.send`) that reach a working agent. `next-step`: the message joins the current turn and is in its next request; every send the turn took up resolves with its answer. `next-turn`: the message waits and starts its own turn; each send resolves with its own turn's answer. `supersede`: the running tool calls finish, the turn ends without another request, its send resolves with `reason: "superseded"` and no text, and the new message starts the next turn.
- **`resumeNotice`**: the first step after a turn DeepSeek Harness closed as `interrupted` (the runtime died during it, and the session was continued) starts with Kilo Code's `RESUME_NOTICE`: `[TASK RESUMPTION] Resume the interrupted task using the existing conversation. …`. The interrupted calls themselves get DeepSeek Harness's unknown-outcome result.
- **`promptDismissesQuestion`**: a user's message sent while `ask_user_question` waits ends the question; its result is Kilo Code's `The user dismissed this question`, and the turn goes on.
- **`cancelKeepsQueue`**: on, `node.stop` keeps the agent's queued messages and takes them up afterwards, in order (messages steered into the stopped turn wait for whenever the agent is next woken); off, it drops them and their sends resolve with `reason: "removed"`. `node.interrupt()` always drops every queue.
- **`cancelStopsJobs`**: on, stopping an agent kills the background jobs it started; their completion notices do not wake it, and reach it with the user's next message.

Commands, through `node.command(name, { session, … })`:

| Command | Params | Result |
|---|---|---|
| `queue` | `session` | `{ queue: [{ id, list, text, source }] }`: the agent's pending messages, next-step ones first |
| `unqueue` | `session`, `id` | `{ removed }`: the message never runs; its send resolves with `reason: "removed"` |
| `promote` | `session`, `id` | `{ promoted }`: a waiting message is steered into the current turn (or wakes an idle agent) |

Behaviors: `natural-end`, `empty-tool-calls-end`, `calls-with-stop-run`, `stop-during-tool`, `stop-during-stream`, `steer-next-request`, `steer-at-final-answer`, `answer-per-turn`, `queue-commands`, `early-stop`, `stop-one-agent`, `interrupt-keeps-runtime`, `resume-after-crash` (see [`feature.mjs`](feature.mjs)).

## How it works

[`rule.mjs`](rule.mjs) holds the decisions as plain functions and the texts; [`plugin.mjs`](plugin.mjs) is mounted at the root, so it sees every agent:

| Hook | What it does |
|---|---|
| `agent/inbox/inserted` | Moves a user's message to the working agent's next-step list (`next-step`), or marks the turn superseded; dismisses open questions; holds the notices of jobs a stop ended |
| `agent/pre-step` | Adds `RESUME_NOTICE` to the first step after an interrupted turn (read from the session's own events, since DeepSeek Harness seeds its crash closers without publishing them); refuses a superseded turn's next step, recording `plugin:littlewhale/turn-lifecycle` with `turnEnd: { reason: "superseded" }` |
| `session/event` `turn/end` | After a stop by the user: kills the agent's running jobs, and wakes a kept queue once the agent is idle (`agent/status`) |
| `tools/execute`, `tools/post-execute` | Give `ask_user_question` a signal of its own, aborted by a new message, and word the dismissed call's result |

It provides `littlewhaleCancelPolicy`, which the runtime's `stop` (runtime/live.mjs) asks whether to keep the agent's inbox. The host (host/node.mjs, host/sends.mjs) sends every message at once and follows the lead's log to answer each send with the turn that claimed its message; host/answer.mjs reads `turnEnd` from this feature's record.

## Where it comes from

- DeepSeek Harness: the agent loop's turn and step ends, inbox lists, `cancel({ keepInbox })`, crash closers, and job tools.
- Kilo Code (MIT): supersede at the step boundary, `RESUME_NOTICE` (`packages/opencode/src/kilocode/session/continuation.ts`), the dismissed-question text (`packages/opencode/src/question/index.ts`), and stopping background jobs with the session.
- Unsloth Studio: holding a stop that comes before its turn starts (runtime/live.mjs, `EARLY_STOP_MS`).
