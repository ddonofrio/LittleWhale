# continue-after-compaction

## What it does

After an automatic compaction that leaves the conversation ending with the summary or a drop's marker, with no message of the user's entering the next step, that step's request ends with Kilo Code's continue message, so the model goes on with its work instead of answering the summary. The message is a harness notice in the session log. Off, after an overflow's re-send, or when a user message starts the step, nothing is added.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `continueAfterCompaction` | toggle, per agent | on, off | on | off | on | off |

It matters mostly with a tail that keeps no turns (verbatim-tail `tailTurns` 0), where a compaction in a tool loop can leave the summary last.

Behaviors: `continue-message`, `no-continue`, `harness-sourced`.

## How it works

[plugin.mjs](plugin.mjs), at the root, watches the session log for compaction-strategy's records of automatic compactions (`pressure`, `cut-thought`, `payload`, `model-switch`) and, on the next `agent/pre-step`, appends a user message with source `{ kind: "littlewhale-continue-after-compaction", form: "notice" }` when [rules.mjs](rules.mjs) `needsContinue` says so. The runtime's own context reminder entering the step does not count as the user's message.

## What it took from which project

The message and when it is sent are Kilo Code's (MIT, commit 7c44bcc), `packages/opencode/src/session/compaction.ts`.

## Limits

- DeepSeek Harness sends touching user messages as one, so the message may share a wire message with the runtime's context reminder.
