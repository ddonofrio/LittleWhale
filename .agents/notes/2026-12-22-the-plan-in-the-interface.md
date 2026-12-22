# The plan in the journal and in the chat

A long run of Mini Coder has a lead with a goal and several tasks, and one subagent after another, each with its own, and none of it could be seen but in the trace. The [run canvas](../../docs/runs.md#the-plan) now shows the plan above the journal's messages, and [Mini Coder's chat](../../docs/mini-coder.md) shows its goal in a line that opens to the same: the tasks with their states and outcomes, the agents under the task each was launched for, and what waits for the user.

- The [Smart Planner](../../engine/features/smart-planner/README.md) already recorded every change of the plan, so nothing changed in the engine. [`web/run-plan.mjs`](../../web/run-plan.mjs) folds those records with the feature's own operations, from what was added to the node's trace since the last look, and `GET /api/runs/<id>/plan` gives a page only the agents that changed since what it has. Reading the trace, rather than asking the open node, also serves a run that has ended.
- What an agent leaves goes from the planner's tree when its answer is delivered. The interface keeps it until the agent is asked again, since it still waits for the user then.
- [`plan-outline.js`](../../web/public/plan-outline.js) decides what is in sight as a plain function, and [`run-plan.js`](../../web/public/run-plan.js) draws it in both places. Goals written by a small model run to ten lines, so the one in sight is cut to two and is whole in the list.
- With 500 subagents of 8 tasks each, the server read the 4.4 MB trace in 43 ms and answered a change in 2 ms with 1 KB. The page held 38 list lines with the section open, and 50 more took 6 ms.

Left for later: a run that continues another run's session, as a board's may, and a conversation branched by a revert do not show the plan as it was before.
