# compaction-limits-and-refusals

## What it does

Bounds compaction and says what happens when it is not enough. A turn runs at most `compactionAttempts` compactions, or, with no limit, as many as it needs, for as long as they make the prompt smaller. A prompt still over the budget after them is sent with a warning, ends the turn with Kilo Code's "Compaction exhausted" error, or ends the turn with Unsloth Studio's advice naming what fills the prompt (the message just sent, a tool result, the system prompt, …). A prompt that was over the whole window and, compacted, leaves the reply its floor is sent, not refused. A tool call whose next request would leave the reply less than a sixteenth of the window plus 128 tokens does not run, and its result says nothing was written and what to ask for instead.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `compactionAttempts` | number, per agent | 1 to 10 compactions a turn, or no limit | 3 | 2 | 3 | 1 |
| `whenContextCannotFit` | select, per agent | `sendAnyway`, `stopWithError`, `refuseWithAdvice` | refuseWithAdvice | sendAnyway | stopWithError | refuseWithAdvice |
| `refuseToolCallsWithoutRoom` | toggle, per agent | on, off | on | off | off | on |

Without this feature, compaction-triggers compacts once a check and sends a prompt that still does not fit with a warning.

Behaviors: `attempts-cap`, `no-attempts-cap`, `refuse-with-advice`, `stop-with-error`, `send-anyway`, `tool-refused`, `rescue`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleCompactionLimits` to compaction-triggers: `allow` and `count` per turn, and `cannotFit`, which records `rescued`, `sent-anyway`, `exhausted`, or `refused` as `plugin:littlewhale/compaction-limits-and-refusals` and, for the last two, throws an `LlmError` with code `CONTEXT_CANNOT_FIT`, which ends the turn with its text. On `tools/pre-execute` it denies a top-level tool call without room ([rules.mjs](rules.mjs) `noRoomForReply`). The texts are in [rules.mjs](rules.mjs).

## What it took from which project

The attempts cap and "Compaction exhausted" are Kilo Code's (MIT, commit 7c44bcc); the advice (`oversize_advice`, `describe_oversize`), the rescue, the reply floor, and the refused tool call (`describe_unservable_tool_call`, with its levers by tool) are Unsloth Studio's (AGPL-3.0, commit 2453070). Sending anyway is DeepSeek Harness's (MIT) behavior.

## Limits

- The room check uses the token budget's estimate, not the provider's count.
- LittleWhale's tools are matched to Unsloth Studio's levers by name (`write`, `edit`, and `apply_patch` as its file editor, `bash` as its terminal, `run_code` as its Python); any other tool gets the generic lever.
