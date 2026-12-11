# conversation-reminders

## What it does

When another agent or another model takes over a session (today: `set_model`), the next request tells the model which agent it is now, on which model, and whether it can change files, so a small model stops acting as the one before. The first step of a session only records who answers; steps without a change add nothing. Each reminder stays in the history; the newest says it supersedes the others.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `agentSwitchReminder` | toggle | on | off | on | off |

```js
options: { "conversation-reminders": { agentSwitchReminder: true } }
```

The texts, from [`texts.mjs`](texts.mjs), by the new agent's `promptStyle`. An agent is named with its model in parentheses when the model changed.

- `littlewhale`: `<system-reminder>\nYou are now Lead (big). Earlier replies came from Lead (lead); they show its work, not what you can do. You can change files and run commands.\n</system-reminder>` (or `You cannot change files or run commands; if the user needs that, say so.`)
- every other style: Kilo Code's `<system-reminder>\nThe active agent has changed from … to ….\nThis supersedes earlier agent-switch reminders. …\n<capability line>\n</system-reminder>`, with its read-only or writable line.

An agent can change files when it has `write`, `edit`, `apply_patch`, `bash`, `pwsh`, or `run_code`.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted at the root. In `agent/pre-step` it compares the agent's preset and model route with the last speaker, a session projection of its `plugin:littlewhale/conversation-reminders` records, so a resumed session or a session moved to another preset carries on. On a change it records the new speaker and adds the reminder: as a text part of the human message the step enters, as Kilo Code does, or as a user message of its own after a tool result.

## What it took from which project

- **Kilo Code** (MIT, commit 7c44bcc): the switch reminder and its capability lines (`kilocode/session/agent-switch.txt`, `mode-reminders.ts`), persisted with the user's message.
- **DeepSeek Harness:** none of its own beyond a model-change notice its agent loop adds on some steps.
- **Unsloth Studio:** none.

## Limits

- The capability line follows the agent's tools, not the permission rules: an agent whose edits are all denied by rule is still called writable.
- DeepSeek Harness may add its own `[model changed: …]` notice on the same step.
