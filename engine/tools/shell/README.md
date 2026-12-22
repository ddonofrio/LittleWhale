# shell

## What it does

Runs shell commands: `bash` on macOS and Linux, `pwsh` (PowerShell) on Windows. Their library entries are in [`tools/vendor/deepseek-harness`](../../../tools/vendor/deepseek-harness/).

## How to use it

Name the tool in an agent's `tools`. Give the agent the job tools (the [jobs](../jobs/README.md) family) too if it should run commands in the background.

```js
agents: [{ id: "builder", tools: ["bash", "job_output", "job_kill"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `bash` | `command`, `description`, `workdir`, `timeout`, `run_in_background` (only with job tools) | `valid`, `workdir`, `background`, `invalid-arguments`, `failure`, `boundary`, `limits`, `live` |
| `pwsh` | the same; needs the `win32` platform | `unavailable` (scripted), `valid` and `live` (manual, on Windows) |

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-bash` (row `tool-bash`) or `@deepseek-ai/dsh-tool-pwsh` (row `tool-pwsh`) in the agent's preset. Both get `enableRunInBackground` and `promoteOnTimeout` from `shellConfig`: on only when the agent has a job tool, since a background command is read with `job_output` and nothing else, or when the [long-commands](../../features/long-commands/README.md) feature, which gives it the job tools, is on. Commands run in the node's sandbox, in `workspace-write` mode: the environment folder and the temporary folders are writable, everything else is read-only, and an escalation asks the client for approval.

## What it took from which project

The tools, the sandbox, and the escalation prompt are DeepSeek Harness's (MIT).

## Limits

- `pwsh` is tested only for being unavailable off Windows; its `valid` and `live` classes are run by hand on Windows ([manual-tests.md](../../docs/manual-tests.md#powershell)).
- The sandbox lets a command write in the system's temporary folders, which lie outside the environment, and read anywhere; `workdir` may name a folder outside the environment, where writes are denied.
- Output too long for the result is spilled to a file in the temporary folder; the tool-result-limits feature owns where it goes.
