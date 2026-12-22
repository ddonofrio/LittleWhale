---
name: task_done tool
source: tools/littlewhale/planning/task-done.json
kind: tool
used: Sent as the description of the `task_done` tool, which the harness gives to an agent with a Smart Planner.
---

Report your current task as complete, as soon as it is. The answer gives you your next task, or tells you that none is left and you can write your final answer.

## Parameters

- outcome: What came out of the task, in one line of at most 200 characters. Only your planner reads it: what you found out belongs in your final answer.
