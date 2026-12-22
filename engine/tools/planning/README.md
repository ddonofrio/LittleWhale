# planning

## What it does

`todo_write`: an agent writes its plan, the whole list each time. `read_plans`: an agent reads the plan of one named agent, or of every agent of its swarm. `exit_plan_mode`: an agent in plan mode presents its plan for the user's review. The family also lists `task_done`, `task_cancel_request`, `task_change_request`, and `leave_pending`, the tools of an agent with a planner, which the [smart-planner](../../features/smart-planner/README.md) feature mounts.

## How to use it

Name the tools in an agent's `tools`. The [todo-list](../../features/todo-list/README.md) feature's `todoParallelInProgress` decides whether several steps may be in progress; the swarm's memory table gives each agent `plans` access (`todo_write` needs write, `read_plans` read). An agent named in `read_plans` is resolved by the agents family's registry, across the whole node.

`exit_plan_mode` is offered to an agent the [plan-mode](../../features/plan-mode/README.md) feature gives plan mode (`planMode`), on a node whose client answers questions; otherwise it is left out with a note. The task tools come with `smartPlanner`, whether or not the agent lists them; listed without it, they are left out with a note.

Classes: `todo_write` `valid`, `invalid-arguments` (two steps in progress with the option off), `boundary` (no plans access), `live`; `read_plans` `valid`, `failure` (no agent by that name), `boundary`, `live`; `exit_plan_mode` `valid`, `unavailable` (no client that answers questions, or no plan mode), `invalid-arguments` (a plan without a `# ` heading), `failure` (outside plan mode), `live`; each task tool `valid`, `invalid-arguments`, `no-task` (no task was written yet).

## How it works

`compile` withholds each tool the swarm's table does not allow, with a note (`The tool todo_write is not offered to Lead: its swarm does not give it Write access to Plans.`). It mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-todo` with `allowParallelInProgress`, and the family's [plugin.mjs](plugin.mjs) for `read_plans`, which reads plans from the todo-list feature's `littlewhaleTodos` and names agents with `littlewhaleAgents`; an agent that stopped before its node last closed is found in swarm-shared-state's records of the node's folder, with the plan it left. Its description and parameters come from `prompts/littlewhale/tools/read_plans.md` and `tools/littlewhale/memory/read_plans.json`.

[exit-plan-mode.mjs](exit-plan-mode.mjs) registers `exit_plan_mode` with DeepSeek Harness's description and parameter, read from `prompts/vendor/deepseek-harness/tools/exit-plan-mode.md` and `tools/vendor/deepseek-harness/planning/exit-plan-mode.json`. It checks the mode and the plan, saves the plan, asks the review through DeepSeek Harness's user-questions service, and ends the turn; the plan-mode feature's `littlewhalePlanMode` service holds the state and its README says what each answer does.

## What it took from which project

`todo_write` and `exit_plan_mode` are DeepSeek Harness's (MIT); the review's answers are Kilo Code's (see plan-mode). `read_plans` is LittleWhale's, ported from the old runtime (`web/runtime/cordis/swarm-tools.mjs`).

## Limits

- `read_plans` without a name lists the caller's swarm only; a plan of an agent of another swarm is read by its name.
- See the todo-list feature's limits.
