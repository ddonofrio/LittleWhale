# terminals

## What it does

Gives an agent long-lived terminals: `terminal_open`, `terminal_send`, `terminal_read`, `terminal_signal`, `terminal_close`, and `terminal_list`. A terminal keeps its shell, folder, and variables between commands.

## How to use it

Name the tools in an agent's `tools`; add a job tool (the [jobs](../jobs/README.md) family) for `terminal_send` to run in the background.

| Tool | Parameters | Classes |
|---|---|---|
| `terminal_open` | `type`, `name`, `cwd` | `valid`, `cwd`, `invalid-arguments`, `failure`, `boundary`, `live` |
| `terminal_send` | `sessionId`, `text`, `submit`, `run_in_background` (only with job tools) | `valid`, `background`, `failure`, `boundary`, `limits`, `live` |
| `terminal_read` | `sessionId`, `offset`, `count` | `valid`, `failure`, `live` |
| `terminal_signal` | `sessionId`, `signal` | `valid`, `invalid-arguments`, `live` |
| `terminal_close` | `sessionId` | `valid`, `failure`, `live` |
| `terminal_list` | none | `valid`, `live` |

## How it works

The root `terminal` rows are off. `compile` mounts, in the agent's preset, a group (`lw-terminals`, isolating the `terminals` service) with DeepSeek Harness's `@deepseek-ai/dsh-terminal` service, `@deepseek-ai/dsh-terminal-bash` with the platform's shell dialect (`bash`, or `pwsh` on Windows), and `@deepseek-ai/dsh-tool-terminal` with `enableRunInBackground` on only for an agent with job tools. Commands run in the node's sandbox like `bash`'s.

## What it took from which project

The terminal service, shells, and tools are DeepSeek Harness's (MIT).

## Limits

- The sandbox's limits are `bash`'s: temporary folders are writable and a `cwd` outside the environment is allowed, read-only.
- Each agent has terminals of its own; one agent cannot read another's.
