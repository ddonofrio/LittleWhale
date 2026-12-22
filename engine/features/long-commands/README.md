# long-commands

## What it does

A shell command that takes long gives the turn back to its agent, with what it printed so far, and keeps running. The agent then attends it: it waits again, reads it, stops it, or sends it to the background, where it goes on while the agent does other things and after the agent has answered. The harness ends no command by itself. So a command that hangs costs one wait before the model sees it, a build or a test suite runs to its end however long it takes, and each look is a step of the agent, at which its [planner](../smart-planner/README.md) and the [chronometer](../task-chronometer/README.md) act.

The agent plans nothing for it: it calls `bash` as always, and a command that ends within its wait returns what it always returned.

## How to use it

| Option | Kind | Effect | Every preset |
|---|---|---|---|
| `longCommands` | toggle | The whole behavior | off |
| `commandWaitSeconds` | 10–3600 | How long a command runs, or is waited for again, before the agent is told, when the call does not say | 120 |
| `longestCommandWaitSeconds` | 10–86400 | The longest wait a call may ask for | 3600 |

It is on in [Mini Coder](../../../harnesses/littlewhale/mini-coder/mini-coder.json).

**The call's own wait.** `timeoutMs` of `bash` and `pwsh`, and `timeout_ms` of a `job_output` that waits, say how long to wait before the agent is told, not when the command is killed: nothing kills it by time. Less than 10 seconds is taken as 10 (`SHORTEST_WAIT_SECONDS`): each look is a model call over the whole context, and a wait ends as soon as its command does, so the floor delays nothing. More than the longest is taken as the longest, and the result says so. A look without waiting is made at once, unless it comes less than 10 seconds after another; then it waits for the rest of them.

**What the agent reads** after a wait, added to the tool's own result ([`rules.mjs`](rules.mjs), `lookText`):

```
[still running after 120000ms; moved to background job bash-18b71ef7d09b4ec4]

The command is still running, after 2 minutes. No output yet.
- To wait for it: job_output {"job_id": "bash-18b71ef7d09b4ec4", "wait": true}
- To read what it prints without waiting: job_output {"job_id": "bash-18b71ef7d09b4ec4"}
- To stop it: job_kill {"job_id": "bash-18b71ef7d09b4ec4"}
- To let it run while you do other things: job_background {"job_id": "bash-18b71ef7d09b4ec4"}
```

The time is the command's whole time, not that since the last look. After it comes `No output yet.` while it never printed, `What it printed so far is above.` at the first look, `What it printed since you last looked is above.` or `No new output since you last looked.` at the next. Each look carries only what came since the last, and the last one the exit code. How much of a long output the model reads, and where the whole of it is kept, is [tool-result-limits](../tool-result-limits/README.md)'. A stop answers once the command has ended: `The command is stopped, after 6 minutes.`

**While a command is unattended**, that is, running and not in the background, the agent runs no other command and gives no answer. Its other tools work: reading and editing files, launching a subagent, the browser. A second command is refused, and an answer is held, with the same line and calls:

```
This command did not run: your command `npm run build` is still running, after 5 minutes.
- To wait for it: job_output {"job_id": "bash-…", "wait": true}
- To stop it: job_kill {"job_id": "bash-…"}
- To let it run while you do other things: job_background {"job_id": "bash-…"}
```

A held answer opens `Your answer was not delivered: your command …` and ends `Then give your whole answer again.` After three answers held in a row with no call between them (`ANSWERS_HELD`), the command is sent to the background and the answer goes through, so that a model that only answers does not go round for ever.

**In the background**, by `job_background` or from its start by `run_in_background`, a command belongs to the run:

- the agent goes on with other commands, and is told when it ends, as [background-jobs](../background-jobs/README.md) does;
- an answer given while some run there is held once, with a note that names each, since when, and the calls that wait for it and stop it: `If it is meant to go on, give your whole answer again: it stays running.` The next answer goes through. A later one is held again only for a command the agent was not reminded of;
- it outlives the agent that started it, and lives until it ends, somebody stops it, the user stops the run, or the node closes. Any agent with a shell reads it and stops it by its id; one that has not read it before reads all that is kept of its output (the newest 256 KB, 16 KB once it has ended);
- whoever launched the agent reads under its answer what it left running, since when, and how to have it read and stopped, in terms of the tools it has. The user reads it once under the lead's answer (`Still running: …`), or as a notice when the answer is a JSON object of a schema.

A server started with `&` is not a running command: its call returned, and it lives until the node closes, as the [os-sandbox](../os-sandbox/README.md) says.

**The tools.** Every agent with a shell has `job_output`, `job_kill`, and `job_background` from its first request; those its definition does not list, this feature gives it.

**How many.** An agent may have as many commands in the background as `maxJobsPerAgent` of background-jobs says; one more is refused with their list.

Behaviors: `gives-back`, `quick-unchanged`, `nothing-lost`, `hung-command`, `asked-wait`, `looks-apart`, `no-time-limit`, `second-refused`, `answer-held`, `answers-again-and-again`, `sent-to-background`, `reminded-once`, `outlives-its-agent`, `user-told`, `ends-with-the-run`, `server-lives`, `tools-from-the-start`, `background-limit`, `each-look-a-step` (see [`feature.mjs`](feature.mjs)).

## How it works

DeepSeek Harness's shell tool registers every command as a job while the agent has the job tools, waits for the job, and leaves it running when the wait ends (`promoteOnTimeout`). `compile` mounts the job tools for each agent with a shell, on the row the [jobs](../../tools/jobs/README.md) family mounts (`jobsRow`), and raises the shell executor's ceiling (`maxTimeoutMs`) to the longest wait; the [shell](../../tools/shell/README.md) family turns the hand-over on. [`plugin.mjs`](plugin.mjs), at the root:

- `tools/execute`: puts the wait in the arguments the tool runs with; the log keeps the call as the model made it;
- `tools/post-execute`: adds the text above, waits for the end of a command the agent stopped, and adds to a launch's result what the subagent left running;
- `tools/pre-execute`: refuses a second command, and one too many in the background;
- `agent/turn-stopping`: holds an answer, unless another feature has already sent the agent on, or records what the user is told (`answerNote`, which [`host/answer.mjs`](../../host/answer.mjs) puts under the answer);
- the end of an agent: gives what it left running to the run ([`registry.mjs`](registry.mjs)). In DeepSeek Harness's registry a job without an owner is one any agent reads and stops, that no agent's end cancels, and that ends with the runtime; its interface has no way to take the owner off a job, so that file writes the registry's own record, and fails aloud if it finds it changed;
- `session/event`: when the user stops the lead, ends the commands of the run, where `cancelStopsJobs` of [turn-lifecycle](../turn-lifecycle/README.md) says so;
- `llm/stream`: marks the agent's requests for the gateway transform ([`transforms.mjs`](transforms.mjs)), which words the arguments of a command, the same in every request, so the prompt cache is kept. An agent's own [tool texts](../tool-texts/README.md) come after it and win;
- `system-prompt/assemble`: leaves out DeepSeek Harness's guidance on background jobs, which tells the agent to stop what no longer matters before it answers.

[`tool-plugin.mjs`](tool-plugin.mjs) is `job_background`, in each agent's preset; its texts are its files in the [tool](../../../tools/littlewhale/shell/job-background.json) and [prompt](../../../prompts/littlewhale/tools/job-background.md) libraries.

Three features know of it: [tool-call-timeout](../tool-call-timeout/README.md) sets no limit on a command or a wait for one, background-jobs keeps places in the registry for the commands of one step, and [tool-result-notes](../tool-result-notes/README.md) does not count the results of a job that still runs as repeats. The commands of each agent are kept in memory while one of them runs.

## What it took from which project

DeepSeek Harness (MIT): the job registry, the hand-over of a command whose wait ends, and the job tools; its own start wait is 120 seconds too, and its longest 600. Kilo Code and Unsloth Studio stop a command at its time-out. The time and the calls in each result, the refusal and the held answer, the background that outlives its agent, and the bounds are LittleWhale's.

## Limits

- A subagent that ends without an answer, because its model failed or its planner stopped it, leaves its commands to the run too, and whoever launched it is told. One the user stopped does not.
- The output of a command has one reading position: two agents that follow the same one at once each read a part.
- The commands of the agents of a workflow or a Ralph loop go on as others do, but their caller is not told.
- An agent that stops a command does not read what it printed after the last look, unless it reads the job once more.
- `tail` and other filters print nothing until what feeds them ends, so their command shows `No output yet.` until then, hung or not. The time beside it is what tells them apart.
- Terminals and workflows have waits of their own, which this feature does not change. Neither does it look in on a subagent launch.
