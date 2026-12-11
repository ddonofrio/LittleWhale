# session-store

## What it does

Decides what happens to the sessions DeepSeek Harness keeps: how long they are kept, whether agents may search their text, and whether another tool's transcript may become one. Every agent's conversation is a session, an append-only log in the engine's home (`<home>/dsh/sessions/--<folder>--/<session>/session.v4.jsonl.zstd`), one per lead and one per subagent; a node continues one with `engine.open({ session })`, and a session held by another node cannot be continued. The engine lists, reads, removes, sweeps, and imports sessions with no node open ([api.md](../../docs/api.md#sessions)).

## How to use it

| Option | Kind | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|
| `retentionDays` | number, 1 to 3650, or no limit | no limit | no limit | no limit | no limit |
| `sessionSearch` | toggle | off | off | off | off |
| `transcriptImport` | toggle | off | off | on | off |

```js
options: { "session-store": { retentionDays: 30, sessionSearch: true, transcriptImport: true } }

const sessions = await engine.sessions({ folder: "/work/site" });          // [{ id, title, parent, cost, updatedAt, open, … }]
const { events, children } = await engine.session(sessions[0].id);
await engine.removeSession(sessions[0].id);                                 // { removed: [id, …its subagents'] }
await engine.sweepSessions({ olderThanDays: 30, folder: "/work/site" });   // { removed, kept }
const { session } = await engine.importSession({ definition, environment: { folder: "/work/site" }, transcript });
const node = await engine.open({ definition, environment: { folder: "/work/site" }, session });
```

- `retentionDays`: when a node opens, the sessions of its folder idle longer than this are deleted with their subagents' sessions. A session is as fresh as its freshest subagent's, and a subagent's as its top session; a tree a node of this engine holds is kept whole, and so is the session the node continues. Kilo Code's retention is off unless enabled, with 30 days then.
- `sessionSearch`: whether the [sessions](../../tools/sessions/README.md) tools `session_search` and `session_event_search` search text; off, they answer that search is off, and listing, reading, and tracing work.
- `transcriptImport`: whether `engine.importSession` takes a Claude Code or Codex transcript (JSONL). The new session holds the transcript's turns: one turn per user message, one step per assistant message, each tool call with its result; a call left unanswered gets an error result. Reasoning (which no other model can replay) and parts the runtime cannot hold are dropped, and `dropped` says which.

Behaviors: `resume-after-kill`, `owned-elsewhere`, `retention-sweep`, `import-claude`, `search-same-folder`, `list-and-read`, `remove-tree`.

## How it works

DeepSeek Harness's session, persistence, and resume run as they are: its JSONL backend writes each batch of events durably, one writer per session, and resuming a log closes an interrupted turn with synthetic results before the next one.

- [`host/sessions.mjs`](../../host/sessions.mjs) reads the logs from the host side: the compressed log decoded frame by frame, so a log being written yields its complete frames; a read is kept while the file is unchanged. It removes a session's folder.
- [`host/session-api.mjs`](../../host/session-api.mjs) is the engine's session calls, and the sweep a node's open runs under `retentionDays`.
- [`rules.mjs`](rules.mjs): `expiredRoots` (which sessions a sweep deletes), `treeOf`, `describeSession` (title, turns, and the cost-accounting feature's totals of a log).
- [`transcript.mjs`](transcript.mjs): `parseTranscript` reads Claude Code's and Codex's JSONL into user and assistant steps; `transcriptEvents` makes the session's events: the lead's preset (`agent-preset/selected`), an empty system message without sections, which the runtime rebuilds from the lead's prompt at the next step, then the turns.
- [`plugin.mjs`](plugin.mjs), mounted when `transcriptImport` is on, answers the command `session-import`: it builds the log, has the session store check it by preparing a detached session from it, and stores it through `sessionPersistence`, as the agent loop stores a new session. `engine.importSession` opens a short-lived node of the definition to run it, and closes it.
- `sessionSearch` is read by the sessions family's `compile`, which keeps its own in-memory index per agent (`openAt: never` when off): an index exists only for agents that have the tools.

A subagent's launch counts and its `task_id` are restored when its root session is continued (the agent-definition and subagents features' records); a swarm's stopped agents are the swarm-shared-state feature's to keep.

## What it took from which project

- DeepSeek Harness (MIT): the session log, its persistence and resume, its index and session tools.
- Kilo Code (commit 7c44bcc, MIT): the retention rule (`src/kilocode/session/retention.ts` `expiredRoots`), off unless enabled; the transcript parser (`src/kilocode/session-resume/index.ts`), whose mapping is replaced by DeepSeek Harness's events.

## Limits

- Only the current log format (`session.v4`) is read from the host side; a session of an older format DeepSeek Harness has not migrated yet is not listed.
- A session another process holds is not seen as held: removing or sweeping it there is not refused.
- The sweep runs when a node of the folder opens; there is no timer.
- Reading a session reads its whole log.
- An imported session's assistant messages name the transcript's model, which the runtime cannot replay reasoning for; images and server tool results are dropped.
