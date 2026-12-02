---
name: todo_write tool
source: packages/todo/tool-todo/src/index.ts:136, packages/todo/tool-todo/src/index.ts:45
kind: tool
used: Registered by the tool-todo plugin so the model can record and update its task list; the active-status sentence depends on the allowParallelInProgress config.
---

Record and update a task list to plan multi-step work and show progress; skip it for trivial single-step tasks. Add one todo per concrete step before you start. {{activeStatusClause}}Mark each todo `completed` as soon as it is done.

## When allowParallelInProgress is true

{{activeStatusClause}} is: While work remains, keep the todos being worked on `in_progress`, several only when work runs in parallel. 

## When allowParallelInProgress is false

{{activeStatusClause}} is: While work remains, keep exactly one todo `in_progress`. 

## Parameters

- todos: The COMPLETE task list, replacing any previous list.
  - content: What the task is — a short imperative line.
  - status (one of: pending, in_progress, completed): pending (not started) | in_progress (now) | completed (done).
