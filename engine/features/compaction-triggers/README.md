# compaction-triggers

## What it does

Decides when an agent's context is compacted, and asks the agent's compaction strategy to do it:

- before every request, at a new turn and between the steps of a tool loop, when the measured prompt is over the threshold (a share of the window, never above the prompt budget);
- when the provider answers that the prompt does not fit, before any output: one compaction with no tail but the current message, then the step is sent again, at most `overflowRetries` times a turn (with no limit, while each compaction leaves the prompt smaller); after that the turn ends with `CONTEXT_OVERFLOW` and the provider's words;
- when the serialized request is over `maxRequestBytes`;
- before the first request to a model with a smaller window, after a model switch;
- after a reply the window cut while the model was thinking, with a note that the thinking stopped;
- after a reply the window cut, for [output-cut-recovery](../output-cut-recovery/README.md) to ask for it again in the same step;
- when asked: the node command `compact` (and the `compact` tool), which runs one compaction now if the agent is idle, else when its turn ends.

A rate limit or a 429 is never an overflow, and an overflow pattern after output has streamed is not one either.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `autoCompact` | toggle, per agent | on, off: off, only the `compact` command compacts | on | on | on | on |
| `thresholdPercent` | slider, per agent | 10 to 100% of the window | 85 | 75 | 100 | 100 |
| `overflowRetries` | number, per agent | 0 to 10, or no limit: re-sends a turn after an overflow | 2 | 1 | 3 | 1 |
| `maxRequestBytes` | number | 1000 to 100,000,000, or no limit | no limit | no limit | 1250000 | no limit |
| `recoverCutThought` | toggle, per agent | on, off | on | off | off | on |

The four after `autoCompact` apply when it is on. `node.command("compact", { session })` answers `{ compacted, strategy, before, after }`.

Behaviors: `pressure-before-request`, `below-threshold-nothing`, `threshold-capped-by-budget`, `mid-tool-loop`, `overflow-resends`, `overflow-after-output`, `rate-limit-not-overflow`, `overflow-retries-run-out`, `overflow-retries-zero`, `overflow-unlimited`, `auto-off`, `manual-below-threshold`, `request-bytes`, `model-switch`, `cut-thought`, `drop-strategies-recover`.

## How it works

[plugin.mjs](plugin.mjs), at the root, hooks `agent/pre-step` (prepended, so the compaction lands before the request is built), `agent/request-error` (returns `retry` after an overflow's compaction, so DeepSeek Harness's loop builds the request again from the compacted surface), `agent/request` (model switch), and `agent/assistant-stream` (whether output streamed, and a thought cut at the window). It measures with `littlewhaleTokenBudget` and compacts with `littlewhaleCompaction` (compaction-strategy), as many times a turn as `littlewhaleCompactionLimits` allows (one when that feature is not mounted); a prompt still over the budget goes to that feature's `cannotFit`, or is sent with a warning. It provides `littlewhaleCompactionTriggers` with `compactWhenIdle(agent)` and `scheduled(agent)` for the context tools, and `compactFor(agent, { target, signal, reason })`, which compacts an agent now, inside its turn, toward `target` tokens of the budget's measure, for a tool that needs room (the memory family's `read_context`); and `compactForReply(agent, { turn, step, signal })`, which frees all the strategy can after a reply the window cut (reason `cut-reply`). The patterns and thresholds are in [rules.mjs](rules.mjs).

Once a trigger fired, and before any turn is summarized or dropped, the features that free context without a model call are asked first (`RELIEFS` in [plugin.mjs](plugin.mjs), in order): [tool-argument-elision](../tool-argument-elision/README.md) (`littlewhaleArgumentElision`), [tool-result-pruning](../tool-result-pruning/README.md) (`littlewhaleToolResultPruner`), and [media-in-context](../media-in-context/README.md) (`littlewhaleMedia`). Each may offer `beforeCompaction(agent, input)` and `afterCompaction(agent, input)`, answering `{ changed }`, with `input` `{ reason, turn, step, signal, entering, limits, threshold }`; a prompt they bring under the threshold is not compacted unless the compaction was forced (an overflow, a cut thought, the request size). `afterCompaction` runs after each compaction that changed the context. A request over `maxRequestBytes` goes first to `littlewhaleToolResultPruner.prune`; a prune that frees nothing, or no pruner, leaves the request to a compaction.

## What it took from which project

The pressure check is DeepSeek Harness's (MIT) `compactIfNeeded` before each step, with Kilo Code's (MIT, commit 7c44bcc) threshold over the usable window. The overflow patterns and exclusions are Unsloth Studio's (AGPL-3.0, commit 2453070) and pi-ai's, with DeepSeek Harness's `CONTEXT_WINDOW_EXCEEDED` code; re-sending after one compaction is Kilo Code's overflow recovery. The request-bytes limit is Kilo Code's payload guard; the cut-thought note is Unsloth Studio's `cut_thought.py`.

## Limits

- The check runs before a step: a single tool result that overflows the window is compacted around only at the next step.
- An overflow detected by pi-ai before the request is sent (its own estimate already over the window) ends the turn without a re-send.
