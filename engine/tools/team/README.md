# team

## What it does

Gives an agent and the subagents it starts a shared task board: `team_task_create`, `team_task_get`, `team_task_list`, and `team_task_update` (claim, release, edit, set dependencies, complete, reopen, reassign, delete). The agent also reads the team's guidance in its system prompt.

## How to use it

```js
agents: [{ id: "lead", tools: ["team_task_create", "team_task_list", "team_task_update", "subagent"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `team_task_create` | `subject`, `description`, `blocked_by`, `write_scopes` | `valid`, `invalid-arguments`, `boundary`, `live` |
| `team_task_get` | `task_id` | `valid`, `failure`, `live` |
| `team_task_list` | `status`, `owner`, `unowned`, `ready`, `cursor`, `limit` | `valid`, `filters`, `live` |
| `team_task_update` | `task_id`, `expected_revision`, `action`, and the action's fields | `valid`, `invalid-arguments`, `failure`, `live` |

`boundary`: a write scope must be a path inside the workspace. Teammates are started and messaged with the [agents](../agents/family.mjs) family's tools.

## How it works

The board is the platform's `agent-team` service at the root, kept in the root session's log. `compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-agent-team` (row `tool-agent-team`) in the agent's preset, and the family's plugin (`plugin.mjs`, row `littlewhale-team-mode`) at the root. DeepSeek Harness shows the tools and guidance only in Team mode, which its interface switches on; the plugin switches it on for each new root session, as `agent-team`'s own `defaultEnabled` would. An agent without the tools sees neither the tools nor the guidance.

## What it took from which project

The board and tools are DeepSeek Harness's (MIT).

## Limits

- Team mode is on for every root session of a node whose definition gives any agent a team tool; the surface still shows the tools only to agents that have them.
