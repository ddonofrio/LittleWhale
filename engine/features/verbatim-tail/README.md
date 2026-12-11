# verbatim-tail

## What it does

Decides how much of the newest conversation a summary keeps word for word after it. The tail's target is a share of the prompt budget, clamped between a floor and a ceiling in tokens and always kept below the compaction threshold; at most a number of user turns; and it may start only at a user turn, at any message, or inside the oldest turn that does not fit whole. The tail never separates a tool call from its result. When the tail would leave nothing to summarize, the summary keeps only the current message.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `retainPercent` | slider, per agent | 0 to 90% of the budget | 25 | 16 | 25 | 30 |
| `retainMinTokens` | number, per agent | 0 to 1,000,000 | 0 | 0 | 2000 | 0 |
| `retainMaxTokens` | number, per agent | 0 to 1,000,000, or no limit | no limit | no limit | 15000 | 15000 |
| `tailTurns` | number, per agent | 0 to 100 user turns, or no limit | no limit | no limit | 2 | no limit |
| `tailCut` | select, per agent | `anyMessage`, `turnStart`, `splitTurn` | turnStart | anyMessage | splitTurn | turnStart |

The tail is used by summary-compaction; mount both.

Behaviors: `tail-after-summary`, `tail-cuts`, `tail-turns`, `retain-clamp`, `nothing-to-summarize`, `retain-below-threshold`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleTail.start(agent, { items, from, limits, tailZero })`, which returns where the tail starts among the surface's items and its target ([rules.mjs](rules.mjs) `retainTarget`, `tailStart`). A share at or above the agent's `thresholdPercent` (compaction-triggers) is taken as one point below it. The summary's record holds the target and whether the tail gave way (`detail.tailTarget`, `detail.tailZero`).

## What it took from which project

`anyMessage` is DeepSeek Harness's (MIT) retention region (any balanced node, `region.ts`, 16% of the budget); `turnStart` is Unsloth Studio's (AGPL-3.0, commit 2453070) `tail_start` (30%); `splitTurn`, the 2000-token floor, the 15,000-token ceiling, and two tail turns are Kilo Code's (MIT, commit 7c44bcc) `select` in `compaction.ts`.

## Limits

- Counted with the token budget's estimate, so a tail may be somewhat larger or smaller than its target in the provider's tokens.
- A tail that starts inside a turn (`splitTurn`, `anyMessage`) may begin with an assistant message right after the summary's acknowledgement.
