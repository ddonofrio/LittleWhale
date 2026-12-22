# One task, one thing

Since [the planner starts after five minutes](2026-12-22-planner-after-five-minutes.md), each task a planner wrote had to name its `result`, and one whose result was the `answer` was dropped, so that plans would stop ending in "write the report". It lost real work. In one run "Inspect every picture and write defect report" was dropped three times, and so was "Commit and write the record": the planner had called them answers because they end in writing something, and the inspecting and the commit went with them. The planner saw it and could do nothing.

- **The classification is gone.** A task is a title and a detail, and the plan takes it as it is written. Nothing is refused or dropped for its kind, and the log and the journal have no line for it. A `result` in a task is told to the planner as not taken, as any field a task does not have.
- **A task is one thing to do.** The cause was a task that held two. [The planner's instructions](../../engine/features/smart-planner/planner-texts.mjs) now say that work that names two things is two tasks, however small they are, since a task's size of 5 to 30 calls would otherwise invite joining two small ones. Where a planner writes tasks while it judges an answer, it reads "one thing to a task".
- **That the answer is no task stays as guidance**, enforced by nothing, as it was before.

The limit of open tasks, whose tasks beyond it go back to the parent, is as it was. The tests were written and not run. Left to see in the next run: whether the model divides such a task, and whether plans end in "write the report" again. [Smart Planner](../../engine/features/smart-planner/README.md#what-a-task-is) describes it.
