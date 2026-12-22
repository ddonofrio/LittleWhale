# instruction-pins

## What it does

Keeps the user's most recent standing instructions in plain view when an agent's context is compacted. An instruction is a user message of 80 characters or more, or one with an image or a file, that is not a continuation such as "continue", "ok", or "please continue…". The newest `pinnedInstructions` of them before the newest turn are pinned, each charged with its turn group, within 1024 tokens or a tenth of the prompt budget, whichever is smaller; an instruction too large is skipped whole and the next one is taken. A pinned instruction is never dropped by a rolling drop or middle-out, never clipped by middle-out, and a summary whose span holds it ends with it word for word under `## Instructions kept word for word`; a later summary that merges it keeps it. An agent whose strategy is checkpoint has no pins: a checkpoint carries the user's instructions forward on its own.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `pinnedInstructions` | number, per agent | 0 to 16; 0 pins none | 2 | 0 | 0 | 0 |

Mount it with the compaction features.

Behaviors: `survives-rolling-drop`, `never-clipped`, `kept-in-summary`, `continuations-never-pinned`, `oversized-skipped`, `zero-off`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhalePins`: `protects(agent, seq, { budget, entering })`, which compaction-strategy asks for every node it reads, so the node is marked protected (a drop keeps its group, middle-out neither drops nor clips it). summary-compaction appends the pinned instructions of the span it summarizes, word for word ([rules.mjs](rules.mjs) `keptText`). Pins are worked out from the surface each time ([rules.mjs](rules.mjs) `pinnedSeqs`), cached until the surface changes; when a new turn's message is about to enter, every turn on the surface is an earlier one. No record is written.

## What it took from which project

Ported from Unsloth Studio (AGPL-3.0, commit 2453070): `instruction_pin.py` (`is_substantive`, its continuations and punctuation, `pinned_instruction_ids` with its 80 characters, 1024 tokens, and tenth of the budget) and `cloud_compaction.py` (`apply_summary`, the heading).

## Limits

- A pin protects the user's message; the answer after it may still be dropped.
- A summary that merges an earlier one keeps that one's instructions however many there are; the cap applies to the messages pinned now.
