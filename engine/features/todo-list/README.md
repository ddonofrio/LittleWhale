# todo-list

## What it does

Each agent keeps a plan with `todo_write`: a list of steps, each pending, in progress, or completed. A second write replaces the list whole. The plan lasts across turns and when the session is continued, and any agent whose swarm lets it read plans reads it with `read_plans`. The option decides whether several steps may be in progress at once.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `todoParallelInProgress` | toggle, per agent | on: several steps may be in progress at once; off: at most one | off | on | on | off |

The tools are the [planning](../../tools/planning/README.md) family's. A swarm's memory table (`plans: none | read | write | readwrite`, see [definition/README.md](../../definition/README.md)) decides which agent writes and reads plans; an agent in no swarm may write its own.

Behaviors: `replaces-whole-list`, `parallel-refused`, `survives-resume`, `invalid-status`.

## How it works

[plugin.mjs](plugin.mjs), a root plugin mounted when an agent has `todo_write` or `read_plans`, registers the session projection `littlewhaleTodos`, which folds each `todo/write` event into the session's current list ([rules.mjs](rules.mjs)) and, unlike DeepSeek Harness's `todos` projection, is not cleared when a turn starts. It keeps the last list of a disposed agent, so a finished subagent's plan stays readable (and swarm-shared-state records it in the node's folder), and provides `littlewhaleTodos.of(session)` to the planning family. `todo_write` is DeepSeek Harness's tool, configured with `allowParallelInProgress` from the option.

## What it took from which project

`todo_write`, its schema, its texts, and the `todo/write` event are DeepSeek Harness's (MIT). Parallel steps on or off reproduce each project's tool (Kilo Code's `todowrite` allows several). The plan that survives turns and the cross-agent `read_plans` are LittleWhale's.

## Limits

- Three statuses only, DeepSeek Harness's; no cancelled status and no priorities. A status outside them is refused by the schema.
- An agent's plan outlives its node through swarm-shared-state's record of the agent (`agents/<session>.json` in the node's folder), which `read_plans` reads when a node of the same id opens again.
