# A long command is never stopped by the harness, and goes on in the background

[Long commands](2026-12-22-look-in-on-long-commands.md) stopped a command that was still running when its agent answered. The maintainer did not want the harness to end a command by itself, so the rule changed.

A command whose wait has ended is the agent's to attend. While it is, a second command is refused and the answer is held, both with the line that says which command runs, since when, and the calls that wait for it, stop it, or send it to the background with the new tool `job_background`. A command in the background, or started there with `run_in_background`, belongs to the run: it goes on after its agent, any agent with a shell reads it and stops it by its id, and whoever reads the answer is told. An agent that answers with some in the background is reminded once and confirms by answering again.

The job tools follow a command across agents, so no log file was needed: when an agent ends, what it left running loses its owner in DeepSeek Harness's job registry, where a job without one is everybody's and ends with the runtime. The registry has no call for that, so [`registry.mjs`](../../engine/features/long-commands/registry.mjs) writes its record; the vendored tree did not change.

`run_in_background` is offered again to every agent with a shell while the feature is on: its jobs no longer end with the subagent that started them. After three answers held in a row with no call between, the engine sends the command to the background and lets the answer through, so that a model that only answers does not hang a run. A feature can now add a note under the answer to the user (`answerNote`, [`host/answer.mjs`](../../engine/host/answer.mjs)).
