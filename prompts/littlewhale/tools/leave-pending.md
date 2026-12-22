---
name: leave_pending tool
source: tools/littlewhale/planning/leave-pending.json
kind: tool
used: Sent as the description of the `leave_pending` tool, which the harness gives to an agent with a Smart Planner.
---

Leave something for whoever gave you the work, when you cannot resolve it yourself: a decision, a permission, something that is missing, or work that is not yours. They read it with your final answer. Go on with everything else meanwhile.

## Parameters

- item: What they have to decide, give, or do, in one or two sentences that can be understood without your chat.
- blocks_task: true when your current task cannot be finished without it: the task is left with it, and you get your next one. false when you can go on with the task.
