# planning

## What it does

`todo_write`: an agent writes its plan, the whole list each time. `read_plans`: an agent reads the plan of one named agent, or of every agent of its swarm.

## How to use it

Name the tools in an agent's `tools`. The [todo-list](../../features/todo-list/README.md) feature's `todoParallelInProgress` decides whether several steps may be in progress; the swarm's memory table gives each agent `plans` access (`todo_write` needs write, `read_plans` read). An agent named in `read_plans` is resolved by the agents family's registry, across the whole node.

Classes: `todo_write` `valid`, `invalid-arguments` (two steps in progress with the option off), `boundary` (no plans access), `live`; `read_plans` `valid`, `failure` (no agent by that name), `boundary`, `live`.

## How it works

`compile` withholds each tool the swarm's table does not allow, with a note (`The tool todo_write is not offered to Lead: its swarm does not give it Write access to Plans.`). It mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-todo` with `allowParallelInProgress`, and the family's [plugin.mjs](plugin.mjs) for `read_plans`, which reads plans from the todo-list feature's `littlewhaleTodos` and names agents with `littlewhaleAgents`; an agent that stopped before its node last closed is found in swarm-shared-state's records of the node's folder, with the plan it left. Its description and parameters come from `prompts/littlewhale/tools/read_plans.md` and `tools/littlewhale/memory/read_plans.json`.

## What it took from which project

`todo_write` is DeepSeek Harness's (MIT). `read_plans` is LittleWhale's, ported from the old runtime (`web/runtime/cordis/swarm-tools.mjs`).

## Limits

- `read_plans` without a name lists the caller's swarm only; a plan of an agent of another swarm is read by its name.
- See the todo-list feature's limits.
