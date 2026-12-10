# checkpoint-reset

## What it does

Frees an agent's context by resetting it: everything before the newest user turn goes, and the turn in progress keeps what fits of its tool exchanges (down to three quarters of the budget). The user's own earlier messages are carried forward word for word in a `<carried_forward>` block appended to the system message: at most eight, within the smaller of 1024 tokens and a tenth of the budget, oldest first, the first instruction and the one after it together or not at all. Messages such as "continue", "ok", and "thanks" are never carried; the block's own delimiters inside a message are quoted with `‹`. A second reset merges the first block's items into one block. Without the conversation archive, the block ends by saying the dropped turns cannot be retrieved on this turn. A reset that cannot fit is a rolling drop instead.

## How to use it

No options. Use with `compactionStrategy` `checkpoint` (or `by-provider` for a provider on this machine), and mount rolling-drop for the fallback.

Behaviors: `reset-shape`, `block-caps`, `no-continuations`, `opening-pair`, `merged-block`, `delimiters-defanged`, `search-sentence`, `epoch`, `too-large-falls-back`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleCheckpoint.run(agent, job)` to compaction-strategy. It picks the items ([rules.mjs](rules.mjs) `carriedItems`, `pick`), evicts through compaction-strategy's transaction, and records the block as `plugin:littlewhale/checkpoint-reset` `{ kind: "block", items, text }`, folded into a session projection (`littlewhaleCheckpointBlock`), so a session a restarted node continues keeps its block. A reset that is not manual keeps the previous question and its final answer when that answer closed a tool loop, without the tool exchanges, if they fit under the hold target ([rules.mjs](rules.mjs) `completedToolAnswer`, Unsloth Studio's `_try_completed_tool_answer`; the record's detail says `restoredAnswer`). The block is appended to the first system message when the request is built ([transforms.mjs](transforms.mjs)) and priced by the token budget. When the reset still does not fit the budget it answers `cannotFit`, and compaction-strategy runs a rolling drop in the same compaction.

With the conversation archive (not part of this group), `littlewhaleArchive.searchable(agent)` makes the block name `search_conversation`, and `littlewhaleArchive.transcriptPath(agent)` adds the transcript's path; neither feature exists yet, so no end-to-end test covers them.

## What it took from which project

The block's header, sentences, caps (1024 tokens, a tenth of the budget, eight items), continuations, defanging, the opening pair, the merge, and appending to the system message are Unsloth Studio's (AGPL-3.0, commit 2453070) `checkpoint` mode (`render_checkpoint`, `_pick`, `_neutralise`, `_append_to_system`).

## Limits

- Unsloth Studio keeps a reset's epoch and replays it on each request, since it fits a copy of the history and never changes it; a manual reset's epoch stays in force even with automatic compaction off. Here a reset rewrites the session's surface through DeepSeek Harness's replace operation, so every reset, manual or not, stays in force until the next one, and there is no epoch to keep or replay.
- The previous question and answer are restored from a reset's own span only: Unsloth Studio can also restore them when it replays an epoch, which does not happen here.
- The block needs a Chat Completions route.
