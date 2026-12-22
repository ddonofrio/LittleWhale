---
name: task_done tool
source: tools/littlewhale/planning/task-done.json
kind: tool
used: Sent as the description of the `task_done` tool, which the harness gives to an agent with a Smart Planner.
---

Report your current task as complete, as soon as its result is there. The answer gives you your next task, or tells you that none is left and you can write your final answer. When you tried and the result could not be had, the task is not complete: call leave_pending with blocks_task true instead, and say what is missing. While you have been given no task, there is nothing to report.

## Parameters

- outcome: What came out of the task, in one line of at most 200 characters. Only your planner reads it: what you found out belongs in your final answer.
