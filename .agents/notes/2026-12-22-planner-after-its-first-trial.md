# The planner after its first trial on a real model

Mini Coder ran 35 minutes with [Smart Planner](../../engine/features/smart-planner/README.md) on Qwen 4 35B. None of its 25 reviews failed and the plans were in the right order, but the trial showed faults of its rules and texts, corrected here:

- **Answers got lost.** Every subagent's plan ended with "write the answer" as a task. One agent put its report into `task_done` and answered that it was there; another answered "delivered above". The planner now writes no task for the answer, an agent about to answer reads that only its next message arrives and to whom, a held answer is said not to have arrived, the planner sends back one that points elsewhere, and an outcome is kept as a line.
- **The planner gave orders its agent could not follow**, such as a command to an agent without a shell. Each review now names the agent's tools.
- **Advice came as a reprimand.** The only message for an agent stuck on its task was the firm one, which adds "that is not part of your task". `message_agent` has a third kind, `help`, which is no correction toward splitting.
- **A lead of long steps went without a plan.** Its fourth step came after 15 minutes. The new option `firstReviewMinutes`, 2 in every preset, brings the planner in by time as well.
- **Plans** dropped things that were asked for, held tasks that were not work, studied before looking, and stated guesses as facts. The planner's instructions say what a task is, and to keep each thing asked for in the words it was asked in. The goal is no longer held to three sentences, which may have made it drop them.

Left for later: the cost of reviews. They read their chat again from the server's cache only in part, and 10 of the 25 changed nothing.
