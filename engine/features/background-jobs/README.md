# background-jobs

## What it does

What happens to the commands an agent runs in the background: how many may run at once, whether one that finishes wakes its idle agent, and whether the agent may keep terminals open. The tools are the [shell](../../tools/shell/README.md), [jobs](../../tools/jobs/README.md), and [terminals](../../tools/terminals/README.md) families'.

## How to use it

| Option | Kind | Effect | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `jobCompletionWakes` | toggle | A job that settles while its agent is idle sends it one message, and a turn runs; off, the agent reads it with `job_output` or with its next message | on | on | on | off |
| `maxJobsPerAgent` | 1–100, or no limit | Background jobs one agent may have running; one more is refused with DeepSeek Harness's sentence | 4 | 10 | no limit | 4 |
| `terminals` | toggle, per agent | Whether the agent may use the terminal tools it is given | off | off | off | off |

A job belongs to the agent that started it and is killed when that agent ends. Stopping an agent's turn kills its jobs when the [turn-lifecycle](../turn-lifecycle/README.md) feature's `cancelStopsJobs` is on.

Behaviors: `start-returns-id`, `completion-wakes`, `completion-quiet`, `limit-refused`, `child-jobs-end`, `stop-kills-jobs`, `terminals-withheld` (see [`feature.mjs`](feature.mjs)).

## How it works

`compile` changes the platform's `jobs` row (`dsh-jobs-local`): `maxConcurrentJobsPerOwner` is `maxJobsPerAgent`, and no limit its largest value. While [long-commands](../long-commands/README.md) is on, every command is a job from its start, so the registry gets places for the calls of one step besides (`registryLimit`), and that feature refuses one command more than `maxJobsPerAgent` in the background, with a sentence of its own. A job of a shell command then belongs to the run once its agent ends, and is not killed with it. The jobs family (`jobsRow`) reads `jobCompletionWakes` and sets `tool-jobs`' `completionDelivery` to `wakeup` or `quiet`. When an agent is given terminal tools without `terminals`, compile adds a note and mounts [`plugin.mjs`](plugin.mjs) at the root, which takes those tools from each such agent's registry as it is created (`agent/created`).

## What it took from which project

DeepSeek Harness (MIT): the job registry, its per-owner limit and its sentence, the job tools, the wake on a job's end, the terminals. Kilo Code (MIT): stopping background processes with their session (turn-lifecycle).

## Limits

- DeepSeek Harness kills an agent's jobs when the agent ends and has no way to hand a job to another owner, so the report's `jobLifetime` (a subagent's jobs handed to its parent, or jobs that outlive the engine) is not offered.
- Kilo Code's readiness by output pattern or port is not offered: `job_output` with `wait` is the way to follow a job.
