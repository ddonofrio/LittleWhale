# Task Chronometer: an agent knows how long it has been on its task

An agent had no way to tell that a task had taken it an hour (issue 32, section 5). The new feature [task-chronometer](../../engine/features/task-chronometer/README.md), in the options group **Smart**, adds a sentence to the first tool result past every so many minutes: "You have been working on your current task for 15 minutes." It asks for nothing. Each task and each agent has its own time, and several intervals passed in one long call are told as one.

The task and its start come from the [smart-planner](../../engine/features/smart-planner/README.md) feature's service, so it stays a feature of its own: an agent without a planner has no current task and is told nothing, which a note says when the node opens.

It is off in every preset, at five minutes, a first value to be tuned on a long job. As with Smart Planner, the new per-agent option moved the reading print of the two carried [references](../../references/README.md), and only the print was written again.
