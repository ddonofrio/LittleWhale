# A launched agent has ten open tasks at most

In a real run of Mini Coder the lead gave one agent work for several: it worked alone for 45 minutes and its context was compacted twice, with the lead waiting. A brief can also look small and turn into twenty tasks once the agent's planner writes them. The maintainer's rule: an agent has to keep its context low, and more than ten tasks, small as they may be, are too many instructions for one.

[Smart Planner](../../engine/features/smart-planner/README.md#work-that-is-too-much-for-one-agent) has a new option, `mostOpenTasks`, 10 in every preset and in LittleWhale's harnesses. When a planner's call leaves a launched agent with more open tasks, the agent keeps the first and works on, and the others go back to the agent that launched it, under the answer, each for a fresh agent. Nobody is asked and nothing is stopped. The lead has no limit.

- What went back stays gone: it is the parent's from then on, so the planner cannot take it up again when room opens.
- It reaches the parent by the channel of `leave_pending`, kept apart from what the agent left: it is new work, not something blocked.
- A planner reads 800 characters of a tool result, so a parent's planner missed what came after a long answer. What a launched agent left or gave back is now read whole ([`chat.mjs`](../../engine/features/smart-planner/chat.mjs)).
