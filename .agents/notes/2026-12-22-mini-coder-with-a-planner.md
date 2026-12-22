# Mini Coder works with a planner, and leaves its questions for the end

[Mini Coder's harness](../../harnesses/littlewhale/mini-coder/mini-coder.json) turned on [smart-planner](../../engine/features/smart-planner/README.md) and [task-chronometer](../../engine/features/task-chronometer/README.md) for the lead and its three collaborators, at their starting values, and `resumeChild` off: every need gets a fresh collaborator.

It is meant to work unattended for hours, so nobody is there to answer in the middle:

- The lead's [prompt](../../prompts/littlewhale/agents/mini-coder/mini-coder.md) told it to ask the user when it could not start. It now says that the user reads it again at the end, that it decides what was left open, and that what only the user can settle is left with `leave_pending`. What still fails after two fixes is left the same way.
- [Mini Builder](../../prompts/littlewhale/agents/mini-coder/mini-builder.md) stopped when the brief did not match what it found. It leaves that part and does the rest.
- A planner sends back an answer that only asks something while there is work the agent can do. One that asks before it did anything used to pass as talk; a question mark that ends a word now brings the planner, which lets a greeting through.

The end-to-end test found that `leave_pending` asked the user for approval under the `auto` permission mode: [permission-modes](../../engine/features/permission-modes/README.md) knew only the tools an agent lists. It now reads those its features give it too, and the task tools are among those that never ask.

Left for later: tuning the values on a real long job. The scripted tests show what the harness does, not how well a small model follows its planner.
