# worktrees

## What it does

Moves an agent into a git worktree of its own and back: `enter_worktree` creates a worktree and branch and makes it the agent's folder; `exit_worktree` returns to the environment.

## How to use it

```js
agents: [{ id: "builder", tools: ["enter_worktree", "exit_worktree", "bash"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `enter_worktree` | `name`, `from` | `valid`, `name`, `invalid-arguments`, `failure`, `boundary`, `live` |
| `exit_worktree` | none | `valid`, `failure`, `live` |

Both need `git` on the PATH; without it the tools are not offered and the node's notes say why.

## How it works

`compile` mounts, in the agent's preset, a group (`lw-worktrees`, isolating the `worktrees` service) with DeepSeek Harness's experimental `@deepseek-ai/dsh-experimental-worktree` service and `@deepseek-ai/dsh-experimental-tool-worktree`. Worktrees are created next to the repository, as the service does it.

## What it took from which project

The service and tools are DeepSeek Harness's experimental ones (MIT).

## Limits

- The environment must be inside a git repository; the worktree goes where the service puts it, which the sandbox must let it write (`boundary`: outside the writable folders, entering fails with the sandbox's error).
- The plugins are experimental in DeepSeek Harness.
