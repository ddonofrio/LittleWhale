# permission-modes

## What it does

The starting point of every tool call's permission decision, per agent: refuse changes, ask about everything, ask about what is risky, follow the rules, or ask about nothing.

## How to use it

| Option | Kind | Effect |
|---|---|---|
| `permissionMode` | select, per agent | `read-only`, `ask`, `auto`, `rules`, `off`, `full`. Presets: `littlewhale`, `unsloth` auto; `deepseek`, `kilo` rules |
| `sessionModeOverride` | toggle | A client may change a live session's mode with `node.command("permission-mode", { session, mode })` |

Each mode is a base table of permission rules ([`rule.mjs`](rule.mjs)), read before the agent's own: `read-only` denies every tool not declared `readOnly`, and a call that gives such a tool a file to write (`browser_screenshot` with `path`); `ask` asks about everything but the agent's notes, plans, and context, its task tools with them; `auto` classifies everything but read-only tools and those; `rules` adds nothing; `off` allows everything but classifies shells that run without OS isolation; `full` allows everything. The permission rules can override any of them, and the environment feature decides first in every mode.

## How it works

[`plugin.mjs`](plugin.mjs) provides `littlewhalePermissionModes` (`modeOf(agent)`, `tableFor(agent)`), which the permission-rules feature reads, and answers the `permission-mode` command by recording the mode in the session's log (`plugin:littlewhale/permission-modes`); a session projection folds it, so it holds from the next call and when the session is resumed.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): the modes ask, auto, off, full and the tools that never need approval. DeepSeek Harness: the read-only preset. Kilo Code: rules alone.

## Limits

- `off` classifies a shell call unless the os-sandbox feature's `littlewhaleSandbox` service says it runs under OS isolation; without that feature, every shell call is classified.
