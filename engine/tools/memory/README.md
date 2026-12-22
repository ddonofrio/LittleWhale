# memory

## What it does

Nine tools over what a swarm shares ([swarm-shared-state](../../features/swarm-shared-state/README.md)):

- `memory_read`, `memory_write`, `memory_delete`: read a key or the whole episodic memory, set a key, remove one.
- `read_context`, `read_compacted_context`, `read_dialogue`: read another agent's whole conversation, a summary of it written by the reader's own model, or only what it and its user said.
- `write_context`, `write_compacted_context`, `reset_context`: hand the caller's conversation, or a summary of it, to another agent in place of its own, or reset another agent to its instructions.

## How to use it

Name the tools in an agent's `tools`; the agent's swarm memory table decides which it is offered. Agents are named as the agents family names them (`lead`, `coder-1`), across the whole node.

Classes: `memory_read` `valid`, `absent` (a key the memory does not hold), `boundary` (read-only access), `live`; `memory_write` `valid`, `invalid-arguments` (key past 128 characters), `boundary`, `live`; `memory_delete` `valid`, `absent` (a key the memory does not hold), `failure` (empty key), `live`; `read_context` `valid`, `failure` (unknown agent), `limits` (too large for the window), `compact-first` (fits only once the reader's conversation is compacted), `live`; `write_context` and `reset_context` `valid`, `failure` (oneself), `live`; `read_compacted_context` and `write_compacted_context` `valid`, `live`; `read_dialogue` `valid`, `failure`, `boundary`, `live`.

## How it works

`compile` withholds each tool the swarm's table does not allow, with a note, and mounts [plugin.mjs](plugin.mjs) with the allowed ones. Descriptions and parameters come from the library: `prompts/littlewhale/tools/<tool>.md` and `tools/littlewhale/memory/<tool>.json` ([texts.mjs](texts.mjs)). The plugin calls the feature's `littlewhaleSwarmState`.

- `read_context` refuses a context that would not fit the reader's window, less 8 192 tokens, even with the reader's own conversation compacted, and points to the compacted context or the dialogue.
- A context that fits only once the reader's own conversation is compacted is read after a compaction by the engine's compaction features: compaction-triggers' `littlewhaleCompactionTriggers.compactFor(agent, { target })`, aiming at the reader's measure less what the context needs, with the reader's own compaction strategy. If the context still does not fit, or no compaction feature is mounted, it is refused as one that cannot be compacted here.
- The compacted tools summarize with the caller's model (a side request, [`side-request.mjs`](../../runtime/side-request.mjs), waited for while the provider is away; purpose `compaction`) over the other agent's messages and a summary instruction; a failed summary is an error naming the provider's message. `write_compacted_context` refuses oneself before it spends a request.
- `memory_read` of a key the memory does not hold is answered, not failed, since the memory was asked whether it holds the key: an ordinary result, `"<key>" is not in the memory. The keys it holds:` and its keys one per line, the first 20 (`LISTED_KEYS`) with `and <n> more; memory_read without a key reads them all.` after them, or `"<key>" is not in the memory. The swarm's episodic memory is empty.` when it holds nothing.
- `memory_delete` of a key the memory does not hold has succeeded, since the memory is as asked: it is answered as an ordinary result, `"<key>" is not in the memory; nothing changed.`, and nothing is written.
- With the [memory](../../features/memory/README.md) feature on for the agent, `memory_write` asks its `littlewhaleMemory` service first: a key that already holds the value is answered as done with the feature's unchanged text, and nothing is written.
- Read-only tools may run in parallel with other calls.

## What it took from which project

LittleWhale's own tools, ported from the old runtime (`web/runtime/cordis/swarm-tools.mjs`); the model calls and the conversation rewrite run on DeepSeek Harness (MIT).

## Limits

- Values are strings; there is no search over keys.
- A summary costs a request of the caller's model each time; it is not cached.
- See the swarm-shared-state feature's limits.
