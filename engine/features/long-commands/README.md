# long-commands

## What it does

A shell command that takes long gives the turn back to its agent, with what it printed so far, and keeps running. The agent then waits for it again, reads it, or stops it, as often as it needs. So a command that hangs costs one wait before the model sees it, a build or a test suite runs to its end however long it takes, and each look is a step of the agent, at which its [planner](../smart-planner/README.md) and the [chronometer](../task-chronometer/README.md) act.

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
```

The time is the command's whole time, not that since the last look. After it comes `No output yet.` while it never printed, `What it printed so far is above.` at the first look, `What it printed since you last looked is above.` or `No new output since you last looked.` at the next. Each look carries only what came since the last, and the last one the exit code. How much of a long output the model reads, and where the whole of it is kept, is [tool-result-limits](../tool-result-limits/README.md)'. A stop answers once the command has ended: `The command is stopped, after 6 minutes.`

**When the agent answers** with a command still running, the engine stops it and sends the agent a message that says which, after how long, and to give its whole answer again, so that no command stays behind and no answer rests on one that never ended. A command the lead itself put in the background keeps running, as [background-jobs](../background-jobs/README.md) says; a subagent's ends with the subagent, so it is told of that too. A server started with `&` is not a running command: its call returned, and it lives until the node closes.

**The tools.** Every agent with a shell has `job_output` and `job_kill` from its first request; those its definition does not list, this feature gives it. An agent whose definition lists no job tool is still not offered `run_in_background`, is refused it with a sentence, and is not given the guidance on background jobs.

**How many.** An agent may leave as many commands running as `maxJobsPerAgent` of background-jobs says; one more is refused with their list.

Behaviors: `gives-back`, `quick-unchanged`, `nothing-lost`, `hung-command`, `asked-wait`, `looks-apart`, `no-time-limit`, `stopped-at-answer`, `subagent-background`, `server-lives`, `tools-from-the-start`, `left-running-limit`, `each-look-a-step` (see [`feature.mjs`](feature.mjs)).

## How it works

DeepSeek Harness's shell tool registers every command as a job while the agent has the job tools, waits for the job, and leaves it running when the wait ends (`promoteOnTimeout`). `compile` mounts the job tools for each agent with a shell, on the row the [jobs](../../tools/jobs/README.md) family mounts (`jobsRow`), and raises the shell executor's ceiling (`maxTimeoutMs`) to the longest wait; the [shell](../../tools/shell/README.md) family turns the hand-over on. [`plugin.mjs`](plugin.mjs), at the root:

- `tools/execute`: puts the wait in the arguments the tool runs with; the log keeps the call as the model made it;
- `tools/post-execute`: adds the text above, and waits for the end of a command the agent stopped;
- `tools/pre-execute`: refuses `run_in_background` where it is not offered, and one command too many;
- `agent/turn-stopping`: stops what was left running and sends the message, unless another feature has already sent the agent on;
- `llm/stream`: marks the agent's requests for the gateway transform ([`transforms.mjs`](transforms.mjs)), which words the arguments that set a wait and leaves out `run_in_background`, the same in every request, so the prompt cache is kept. An agent's own [tool texts](../tool-texts/README.md) come after it and win;
- `system-prompt/assemble`: leaves out the guidance on background jobs.

Three features know of it: [tool-call-timeout](../tool-call-timeout/README.md) sets no limit on a command or a wait for one, background-jobs keeps places in the registry for the commands of one step, and [tool-result-notes](../tool-result-notes/README.md) does not count the results of a job that still runs as repeats. The commands an agent left running are kept in memory and dropped with it.

## What it took from which project

DeepSeek Harness (MIT): the job registry, the hand-over of a command whose wait ends, and the job tools; its own start wait is 120 seconds too, and its longest 600. Kilo Code and Unsloth Studio stop a command at its time-out. The time and the calls in each result, the stop at the answer, the bounds, and the limit on commands left running are LittleWhale's.

## Limits

- A turn the user stops, or that fails, sends no message: a subagent's commands end with it, and the lead's as `cancelStopsJobs` of [turn-lifecycle](../turn-lifecycle/README.md) says.
- An agent that stops a command does not read what it printed after the last look, unless it reads the job once more.
- `tail` and other filters print nothing until what feeds them ends, so their command shows `No output yet.` until then, hung or not. The time beside it is what tells them apart.
- Terminals and workflows have waits of their own, which this feature does not change. Neither does it look in on a subagent launch.
