# jobs

## What it does

Reads and stops background jobs: `job_output` (the new output of a job, or a wait for it to finish), `job_list` (the agent's jobs), and `job_kill` (cancel one). A job is a `bash` command, a terminal command, or a workflow started with `run_in_background`.

## How to use it

Name the tools in an agent's `tools` next to the tools that start jobs (`bash`, `terminal_send`, `workflow`); those offer `run_in_background` only to an agent that has a job tool.

| Tool | Parameters | Classes |
|---|---|---|
| `job_output` | `job_id`, `wait`, `timeout_ms` | `valid`, `wait`, `invalid-arguments`, `failure`, `limits`, `live` |
| `job_list` | none | `valid`, `live` |
| `job_kill` | `job_id` | `valid`, `failure`, `live` |
| `job_background` | `job_id` | `valid`, `invalid-arguments`, `failure` |

`job_background` sends a running command to the background. The [long-commands](../../features/long-commands/README.md) feature mounts it for each agent with a shell; without that feature a note says it is not offered.

`boundary` does not apply: a job tool touches no file, and a job only runs what another tool, with its own boundary, started.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-jobs` (row `tool-jobs`) in the agent's preset, over the platform's `jobs` service at the root. With the [background-jobs](../../features/background-jobs/README.md) feature, its `jobCompletionWakes` sets the row's `completionDelivery` (`wakeup` or `quiet`); that feature also sets how many jobs an agent may run. `hasJobTools(agent)` is what the shell, terminals, and workflow families ask before they turn background runs on.

## What it took from which project

The tools and the job service are DeepSeek Harness's (MIT).

## Limits

- Jobs live in the runtime's memory: they end with the node.
