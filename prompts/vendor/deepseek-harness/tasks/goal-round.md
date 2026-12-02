---
name: Goal round continuation
source: packages/goal/goal-round-driver/src/prompt.ts:12
kind: task
used: Queued by the goal round driver as a follow-up user message that starts each automatic continuation round while a session goal is active.
---

<goal_round>
Objective: {{JSON.stringify(goal.objective)}}
Round: {{round}}/{{goal.maxGoalRounds}}

Continue working toward the objective in this same session. Treat the current workspace, tool results, and durable session state as authoritative; inspect them instead of assuming earlier narration is still current. Make concrete progress and verify the result. Before claiming completion, gather evidence that the whole objective is achieved, read the current goal, and mark it complete. If work remains, leave the goal active for the next round. Follow the configured goal-tool policy before reporting a blocker.
</goal_round>

## Placeholders

{{JSON.stringify(goal.objective)}}: the active goal's objective as a JSON string.
{{round}}: the next positive round number.
{{goal.maxGoalRounds}}: the goal's configured round limit.
