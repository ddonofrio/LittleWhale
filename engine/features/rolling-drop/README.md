# rolling-drop

## What it does

Frees an agent's context by dropping its oldest whole turns, a tool call always with its result, until the prompt is under a trim target: the threshold less a headroom, so the next request of about the same size does not drop again. The system prompt, the newest user message, and the last group stay. With the notice on, a marker says how many turns were dropped; where a drop leaves two user messages touching, a short placeholder answer goes between them when the request is built. With nothing left to drop, the compaction records that.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `headroomPercent` | slider, per agent | 0 to 90% of the threshold dropped beyond it | 25 | 0 | 0 | 25 |
| `dropNotice` | toggle, per agent | on: a marker counts the dropped turns; off: an empty marker | on | off | off | off |

Use with `compactionStrategy` `rolling`, and with `checkpoint`, which falls back to it.

Behaviors: `oldest-first`, `pairs-together`, `under-trim-target`, `placeholder-between-users`, `priced-drop`, `drop-notice`, `nothing-to-drop`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleRollingDrop.run(agent, job)` to compaction-strategy: [rules.mjs](rules.mjs) `planDrop` takes eviction units (a user turn with what follows it) oldest first, pass after pass, each pass at least 5% when a headroom is kept, and the spans go through compaction-strategy's transaction (a `compaction/prune`, then a replace with the marker). The placeholder is a gateway transform ([transforms.mjs](transforms.mjs)), priced by the token budget. A turn counts when the user wrote it; the runtime's context reminders do not.

When the [conversation archive](../conversation-archive/README.md) is mounted and searchable for the agent, `littlewhaleArchive.searchable(agent)` makes the notice end `Search them with knowledge_search, scope "conversation".` and keeps 2048 tokens for recalling dropped turns; the conversation-archive feature's tests cover it. Nodes the [instruction-pins](../instruction-pins/README.md) feature protects (`littlewhalePins.protects`) are never dropped; its tests cover that.

## What it took from which project

The drop is Unsloth Studio's (AGPL-3.0, commit 2453070) `rolling_window` (`_rolling_window_messages`): oldest unit first, the 0.95 bite, the 2048-token recall reserve, and the placeholder text `[Earlier tool exchange omitted from the rolling context window.]`. The notice is LittleWhale's.

## Limits

- What a drop removes is gone from the model's view; only the archive, when it exists, can find it again.
- The placeholder needs a Chat Completions route.
