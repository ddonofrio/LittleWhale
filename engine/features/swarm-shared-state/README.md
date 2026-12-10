# swarm-shared-state

## What it does

What the agents of a swarm share beyond messages: an episodic memory of keys and values that outlasts the node, and each other's conversations. An agent hears what the memory holds before its first step and of each later change by another agent once, before its next step. An agent may hand its context, or a compacted summary of it, to another agent in place of that agent's conversation, or reset another agent to its instructions. Each swarm gives each of its agents its own access to each part.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `memoryNotices` | toggle | on: agents hear the memory and its changes before their steps | on | off | off | off |

Access is the swarm's, not an option: each agent of a swarm has a memory table (`swarms[].agents[].memory`, see [definition/README.md](../../definition/README.md)) with `fullContext`, `compactedContext`, `episodic`, `plans` (`none`, `read`, `write`, `readwrite`) and `dialogue` (`none`, `read`); a missing field gives the most access. The tools are the [memory](../../tools/memory/README.md) family's; plans are the [todo-list](../todo-list/README.md) feature's.

Behaviors: `memory-shared`, `memory-across-runs`, `first-step-notice`, `change-notice-once`, `no-access-no-notice`, `handover-running`, `handover-idle`, `reset`, `departed-readable`, `handover-after-reopen`.

## How it works

[plugin.mjs](plugin.mjs) is a root plugin, mounted when `memoryNotices` is on or an agent has a memory or plan tool, with the engine home's `swarm-memory/` folder, the node's own folder, and every swarm's access tables. It provides `littlewhaleSwarmState` to the memory family and names agents with the agents family's `littlewhaleAgents` registry.

- Memory: one JSON file per swarm id, `swarm-memory/<swarm>.json`, holding the entries, a version, and the last 200 changes with who made them ([memory.mjs](memory.mjs)). Writes to one file run one after another and replace the file whole ([store.mjs](store.mjs)).
- Notices: on `agent/pre-step`, an agent whose table gives episodic read gets a user message, the whole memory on its first step and the changes since the version it last saw afterwards, leaving out its own. Its own writes do not move what it has seen, so another agent's change made in between still reaches it.
- Handover and reset: the plugin keeps one pending replacement per receiving session. At the receiver's next `agent/pre-step` it replaces the conversation after the system prompt with one user message, in a single surface replacement whose `sourceEventSeqs` cover every node it shadows, preceded by a `compaction/prune` that prices the shadowed span with the token meter's estimator ([context.mjs](context.mjs) `replacementSpan`). It waits a step when the span would split a tool call from its result (`toolPairingBalancedBefore/After`). An agent not working takes it at its next turn.
- What an agent leaves behind ([departed.mjs](departed.mjs)), in the node's own folder (`<engine home>/nodes/<node id>/`, which the host creates per node id): each time an agent goes idle and when it is disposed, `agents/<session>.json` records its name, agent, swarm, conversation, and plan; a context handed to an agent that has not taken it is `contexts/<session>.json`. Both are written whole and read back when a node of the same id opens, with or without `engine.open({ session })`, so another agent still reads a stopped agent's dialogue, context, and plan by its name, and an agent whose session is opened later starts from the context handed to it. The engine never removes an agent's record; a context file is removed once its agent has taken the context.

[access.mjs](access.mjs) maps each tool to the access it needs and writes the refusal the notes give.

## What it took from which project

Ported from LittleWhale's old runtime (`web/runtime/swarm-state.mjs`, `web/runtime/cordis/swarm-tools.mjs`, and the access table of `web/public/swarm.js`). The rewrite uses DeepSeek Harness's (MIT) surface replacement, shadow pricing, and tool-pairing helpers in place of the deprecated session reads, and fixes the old notice that hid others' changes after an own write. The swarm board of Kilo Code is not kept (engine/docs/provenance.md).

## Limits

- The memory is keyed by swarm id: two definitions with a swarm of the same id share it. Writes from two processes are last-writer-wins.
- A stopped agent's record is found by its name only while no live agent of the reopened node has taken that name; the agents family names instances anew in each node.
- A finished subagent cannot be continued with `task_id` after its node reopened (the subagents feature knows only the subagents of its own node), so a context handed to it is taken only if its session is opened.
- Records and contexts of a node id are never removed by the engine; the folder grows with each agent that stops.
- A replacement that would split a tool call from its result waits; an agent that only ever stops mid-pair would wait for its next turn.
- No board, team-task limit, or board notices: Kilo Code's board tools are not kept, and team tasks are the team family's.
