# context

## What it does

Two tools with which a model manages its own context:

- `get_context_info` returns, as JSON, the time, the session id, the agent, the model, the message and part counts, the token usage of the last completed step, the model's context window, and the tokens remaining; for a model that declares no window the last two are null.
- `compact` schedules one compaction for when the agent's turn ends; a second call before then schedules nothing more. Without compaction in the harness it is refused.

## How to use it

Give an agent `get_context_info` or `compact` in its tools. `compact` needs compaction-triggers and compaction-strategy with a strategy's feature; `get_context_info` reads the window and usage from token-budget when it is mounted, and from the model's catalog otherwise.

Classes: `get_context_info`: `valid`, `boundary`, `live`; `compact`: `valid`, `boundary`, `failure`, `live`.

## How it works

[family.mjs](family.mjs) adds the row of [plugin.mjs](plugin.mjs) to the preset of an agent that has either tool. The plugin registers the tools with the descriptions of their prompt files in `prompts/vendor/kilo/tools` ([texts.mjs](texts.mjs)). `compact` calls compaction-triggers' `compactWhenIdle`, which runs the compaction through `agent.runMaintenance` once the agent is idle (a manual compaction: everything a drop may free), and `scheduled` for a second call.

## What it took from which project

Both tools, their descriptions, `get_context_info`'s fields, and `compact`'s two results are Kilo Code's (MIT, commit 7c44bcc), `packages/opencode/src/kilocode/tool/context.ts`. The refusal without compaction is LittleWhale's.

## Limits

- `get_context_info`'s usage is the last step's as the provider reported it; it does not count what was added since.
- Kilo Code always summarizes on `compact`; here the agent's own strategy runs, which may drop turns instead.
