# Smart Planner: a planner beside each agent

Small models on long jobs lost the plan at a compaction, declared the work done with most of it open, dropped everything when one part was blocked, and went on into work nobody gave them (issue 32). The new feature [smart-planner](../../engine/features/smart-planner/README.md), in a new options group **Smart**, takes the plan out of the agent that does the work: a planner beside each agent writes its goal and tasks, the harness tells it one task at a time, and no final answer reaches its parent or the user while there is work it can still do. It is off in every preset.

Decided on the way:

- The planner is a side model request with tools of its own and no session, so nothing compacts, draws, or plans for it. It is the engine's first side request that runs the tool calls it gets.
- The plan is one tree for the run in the root session's log. The todo list and the team board are flat; each agent's tasks are mirrored as `todo/write` events, so the trace draws them.
- The statuses have `left` besides done and cancelled: a task that cannot go on without the agent's parent must stop being the current one for the rest to go on. `leave_pending` says so with `blocks_task`.
- A planner sets a task's status itself when the chat shows it ended and the agent did not report it.
- A turn with a cut reply counts as cut to its end in DeepSeek Harness's loop, and ends after each step. The agent is therefore sent on in a new turn, and the [send ledger](../../engine/host/sends.mjs) lets a turn answer what the turn before it was sent (`turnContinues`).
- The orientation after a compaction gives what the agent was asked again only when the context no longer holds it, whatever the strategy kept.

A failed launch offers to resume the subagent only where `resumeChild` lets it ([subagents](../../engine/features/subagents/README.md)). `renderTurn` of [conversation-archive](../../engine/features/conversation-archive/README.md) takes the lengths it cuts at and the names of who speaks. The trace view shows the planner's records, and a run's live line says when a planner is reading.

Every predefined harness lists the new options, off. The option may differ per agent, which moved the reading print of the two [references](../../references/README.md) LittleWhale carries: the print without the new option was still the recorded one, so only the print was written again, and nothing was measured anew.

A few calls to Qwen 4 35B (IQ4_XS) with the planner's texts gave a goal and tasks, a refusal to stop early, a firm message about work out of scope, and an orientation, each in one answer of 3 to 13 seconds.

Left for later: the values, which are first guesses to be tuned on a long job; the planner's counts since its last review and its view of the chat before a restart; what agents started by `workflow` or `ralph` leave.
