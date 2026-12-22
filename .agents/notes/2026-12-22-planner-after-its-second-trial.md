# The planner after its second trial on a real model

A second run of Mini Coder, 40 minutes with 32 reviews, showed three more faults of [Smart Planner](../../engine/features/smart-planner/README.md):

- **Tasks were closed as done without their result.** An agent reported a task done whose picture could not be taken, and the agent above it closed its own the same way. `task_done` now says that a task is complete when its result is there, and what to do when it could not be had; the planner's `mark_task` says the same.
- **A planner believed what the agent could not have seen.** Eight pictures were described by an agent with no tool that shows one. The planner now believes what the agent's tools allow, or what an agent it launched told it, and sends back an answer that reports more. It compares the claim with the list of tools and checks nothing else.
- **What a planner wrote was dropped in silence.** Three times it put a status or a place inside a task of `write_tasks` or `add_tasks`. The status is not taken, because in that run `left` meant blocked once and "still to do" another time; the tool's answer now says what was not taken and what does it, and a review cannot end, once, before that answer was read. A place inside a task is taken, as it can mean nothing else, and one that names no open task is refused.

The status of a task that cannot go on was renamed from `left` to `blocked` for the same reason.

A task's detail is asked to say what in the work itself shows that it is done: a planner had named "the agent's notes", and the agent wrote a file in the project's.
