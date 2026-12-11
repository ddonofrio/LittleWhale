# tool-result-pruning

## What it does

Shrinks an agent's old tool results in place, without a model call, when its context fills. `headTail` (DeepSeek Harness) keeps the first and last characters of every result over a threshold around the marker `[... tool result middle pruned ...]`. `clearOld` (Kilo Code) walks newest first past the last two user turns, keeps the newest tool output up to a number of tokens, and replaces the older results with `[Old tool result content cleared]` (their images go too), but only when more than a minimum would be freed; it stops at a summary or a result already cleared, and passes over failed calls and the protected tools (`skill`, and the swarm-memory tools `memory_read` and `read_context`). The whole result stays in the session log.

It has no trigger of its own: [compaction-triggers](../compaction-triggers/README.md) calls it once the prompt is over the threshold (before any turn is summarized or dropped), after each compaction, and for a request over `maxRequestBytes`; with `everyTurn` it also prunes when a turn ends.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `pruneToolResults` | select, per agent | `off`, `headTail`, `clearOld` | clearOld | headTail | clearOld | off |
| `pruneWhen` | select, per agent | `underPressure` (before a compaction), `afterCompaction`, `everyTurn` (after each compaction and at each turn's end) | underPressure | underPressure | afterCompaction | underPressure |
| `pruneThresholdChars` | number, per agent, headTail | 1 to 10,000,000 | 4096 | 8192 | 8192 | 8192 |
| `pruneHeadChars` | number, per agent, headTail | 0 to 10,000,000 | 1500 | 4096 | 4096 | 4096 |
| `pruneTailChars` | number, per agent, headTail | 0 to 10,000,000 | 500 | 1024 | 1024 | 1024 |
| `pruneProtectTokens` | number, per agent, clearOld | 0 to 1,000,000 | 4000 | 40000 | 40000 | 40000 |
| `pruneMinFreedTokens` | number, per agent, clearOld | 0 to 1,000,000 | 1000 | 20000 | 20000 | 20000 |

A request over `maxRequestBytes` is pruned under every `pruneWhen`. Mount it with `token-budget`, `compaction-triggers`, and `compaction-strategy`. The Web interface's former options map as `pruneToolResults: true` → `headTail` (false → `off`), and `pruneThresholdChars`, `pruneHeadChars`, `pruneTailChars` to the options of the same names.

Behaviors: `head-tail`, `clear-old`, `clear-old-minimum`, `protected-tools`, `paired-replace`, `under-pressure`, `after-compaction`, `every-turn`, `payload`, `original-kept`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleToolResultPruner` with `beforeCompaction`, `afterCompaction`, and `prune` (the request size), and listens to `agent/turn-stopping` for `everyTurn`. It reads the surface priced by the token budget, plans with [rules.mjs](rules.mjs) (`planHeadTail`, `planClearOld`, `prunesAt`), and rewrites each result through compaction-strategy's [transaction.mjs](../compaction-strategy/transaction.mjs) `rewriteNodes`: a `compaction/prune` pricing the old node, then a `tool/result` replacing it, the same call with new content. Each prune is recorded as `plugin:littlewhale/tool-result-pruning` `{ kind: "pruned", reason, mode, when, results, seqs, freed, … }` with the limits it used. A session pruned this way is continued by a restarted node.

## What it took from which project

`headTail` is ported from DeepSeek Harness's (MIT) `compaction-tool-result-pruner` (`pruneContent`, its marker and defaults), cut by Unicode code point. `clearOld` is ported from Kilo Code's (MIT, commit 7c44bcc) `SessionCompaction.prune` (`PRUNE_PROTECT`, `PRUNE_MINIMUM`, the protected `skill`, the last two user turns, the cleared text), and its moments from Kilo Code's `normal`, `post-compaction`, and `payload-limit` prunes.

## Limits

- `headTail` prunes every result over the threshold, the newest included, as DeepSeek Harness does.
- Results are priced with the token budget's estimate, not Kilo Code's characters over four.
- A pruned result of a resumed session whose log events the index never saw is left alone.
