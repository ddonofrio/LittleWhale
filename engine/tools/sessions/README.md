# sessions

## What it does

Lets an agent look back at earlier sessions of its node's engine: `list_session` and `list_workspace` list them, `session_search` finds sessions by text, `session_trace` places one among its ancestors and descendants, and `session_event_search`, `session_event_read`, and `session_event_trace` search, read, and trace one session's events.

## How to use it

```js
agents: [{ id: "historian", tools: ["list_session", "session_search", "session_event_read"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `list_session` | `workspace_id`, `archived`, `limit`, `offset` | `valid`, `invalid-arguments`, `live` |
| `list_workspace` | none | `valid`, `live` |
| `session_search` | `query`, and filters by session, time, and event | `valid`, `invalid-arguments`, `boundary`, `live` |
| `session_trace` | `session_id` | `valid`, `failure`, `live` |
| `session_event_read` | `session_id`, `seq`, `before`, `after` | `valid`, `failure`, `live` |
| `session_event_search` | `session_id`, `query`, and filters by seq, time, and event | `valid`, `live` |
| `session_event_trace` | `session_id`, `seq` | `valid`, `live` |

`boundary`: a session of another environment folder is neither found nor read ("outside the caller workspace").

## How it works

The platform's session index never opens, so it cannot search. `compile` mounts, in the agent's preset, a group (`lw-sessions`, isolating `sessionQuery`) with an index of its own, `@deepseek-ai/dsh-session-query-sqlite` (in memory, opened at the first search; with the [session-store](../../features/session-store/README.md) feature mounted and its `sessionSearch` off, `openAt: never`, so `session_search` and `session_event_search` answer that search is off while the other tools work), and the tool plugins `tool-session-list` and the experimental `tool-session-query`. `tool-session-list` is named by its file URL (`dshPluginURL` in [`runtime/dsh.mjs`](../../runtime/dsh.mjs)): its bare package name does not resolve from a preset's rows.

## What it took from which project

The index and tools are DeepSeek Harness's (MIT).

## Limits

- The index lives in memory and is rebuilt from the session logs at the first search of each node.
- `session_trace` answers a session that does not exist as one outside the workspace.
