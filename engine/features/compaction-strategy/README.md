# compaction-strategy

## What it does

Chooses how an agent's context is freed when a trigger asks, and does the one strategy that is its own:

- `summary`: the older part is summarized by a model call (summary-compaction, with the verbatim-tail feature's tail);
- `rolling`: the oldest whole turns are dropped (rolling-drop);
- `checkpoint`: everything before the newest turn is dropped and the user's own earlier instructions are carried forward (checkpoint-reset); when even that cannot fit, the same compaction is a rolling drop, recorded with `fallback: "rolling"`;
- `middleOut`: the first turn and the last three message groups stay, middle groups go oldest first, and if that is not enough long tool results and user messages are clipped in the middle, to 1500 characters at each end and then 400; once it clipped, touching user messages are merged, long reasoning is clipped, and the reply is capped at a quarter of the window (at least 1024);
- `by-provider`: a checkpoint for a provider on this machine or a private network, a summary for the others.

Each compaction is recorded as `plugin:littlewhale/compaction-strategy` `{ reason, turn, step, strategy, before, after, changed, fallback?, error?, detail? }`.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `compactionStrategy` | select, per agent | `summary`, `rolling`, `checkpoint`, `middleOut`, `by-provider` | checkpoint | summary | summary | by-provider |

Mount the feature of the chosen strategy with it: a strategy whose feature is not mounted records an error and compacts nothing.

Behaviors: `marker-shapes`, `subagent-brief`, `checkpoint-falls-back`, `middle-out-keeps-ends`, `middle-out-caps-reply`, `per-agent-strategies`, `live-keeps-working` (live), `by-provider`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleCompaction.compact(agent, request)`, which the triggers call: one compaction per agent at a time, over the surface read as items ([surface.mjs](surface.mjs): groups, balanced cuts, protected groups, eviction units) and priced by the token budget. It dispatches to `littlewhaleSummary`, `littlewhaleRollingDrop`, or `littlewhaleCheckpoint`, or runs middle-out itself ([rules.mjs](rules.mjs)). Every strategy that drops changes the session the same way ([transaction.mjs](transaction.mjs)): a `compaction/prune` prices what goes, then a replace operation swaps the span for a marker, with no `compaction/start … compaction/end` bracket, which DeepSeek Harness reserves for a summary (a bracket that ends without an error and holds no summary makes a session it cannot continue). The marker is a user message with the drop notice, or, silently, an empty developer message inside an open step and an empty user message outside one (before a turn's first step, or between turns), since DeepSeek Harness refuses to continue a session whose log has a developer message outside an open step. The request-time half of middle-out is a gateway transform ([transforms.mjs](transforms.mjs)) on Chat Completions requests. A compaction asked for while the agent is idle is filed under the session's latest turn, and a summary's bracket names the turn open, or none between turns. A session whose context was compacted can be continued by a restarted node.

**What opens a turn** is one rule for every strategy, for the pins, and for what is freed beside them ([surface.mjs](surface.mjs) `turnStartOf`): a message of the one the agent works for. For the agent a user speaks to, that is the user's message. For a subagent it is also a message of the agent that launched it: its launch prompt, and each prompt it is continued with. So a subagent keeps what it was asked to do as the agent the user speaks to keeps the user's message (a summary whose tail may start at any message or inside a turn, verbatim-tail's `anyMessage` and `splitTurn`, may retell either). What a subagent says to the one that launched it opens no turn there.

A node another feature protects (the instruction-pins feature's `littlewhalePins.protects(agent, seq, { budget, entering })`, given the prompt budget and the messages about to enter) is never dropped or clipped.

## What it took from which project

The summary strategy and the event shapes (`compaction/start`, `compaction/summary`, `compaction/prune`, `compaction/end`, the replace operation) are DeepSeek Harness's (MIT) compaction. Rolling and checkpoint are Unsloth Studio's (AGPL-3.0, commit 2453070) `context_overflow` modes, and middle-out is its `truncate_middle` (`_truncate_middle_messages`, `_apply_overflow_truncation`), whose marker and clip lengths are kept. Choosing by provider follows Unsloth Studio, which summarizes for cloud connections and resets local engines.

## Limits

- The middle-out request-time rules, like every request-time addition of the compaction features, apply only to routes that speak OpenAI Chat Completions.
- The spec's 800-character reasoning clip is Unsloth Studio's documentation; its code clips at 400 at each end, which is what runs.
