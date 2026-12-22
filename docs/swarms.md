# Swarms

A swarm is one or more agents and what they may do together: which start when the swarm starts, whether they may launch each other as subagents, message each other, switch their own models, and what each may read and write of the swarm's shared memory. One agent is enough: the swarm still decides what that agent may do.

Open **My Little Whale** → **Swarms**. The view works like every [collection view](desktop.md#collection-views): **Add Swarm**, the **LittleWhale** and **Vendor** folders of predefined swarms, **Duplicate** and **Delete** on right click, drag to reorder, **Sort Alphabetically** on the empty view.

## The swarm form

### Name and agents

- **Name** of the swarm.
- **Agents**, picked in order like an agent's models.
- Under each agent, **Run when the swarm starts**. The only agent of a swarm always starts; with several, at least one must. The first agent that starts (and has a model) is the **lead**: the one that receives the messages of the workflow.

Agents that do not start on launch wait to be launched as subagents.

### What agents may do

| Setting | Default | What it allows |
|---|---|---|
| **Let each agent switch its own model, among its own models** | On | The agent may move to another of its models with `set_model`. Shown off, and unavailable, while no agent has more than one model |
| **Let each agent set its own reasoning effort** | On | The agent may raise or lower its own reasoning effort. Shown off, and unavailable, while the agents' models offer a single level |
| **Let agents launch subagents** | Off | Agents may launch others as subagents (below) |
| **Let agents send messages to each other** | On | Running agents may message each other by name with `send_message` |

### Subagents

With **Let agents launch subagents** on:

- **Agents that can be launched**: at least one agent of the swarm, the first by default. Every agent of the swarm may launch any of them, unless its own form ticks only some ([Agents it may launch](agents.md#agents-it-may-launch)).
- **At the same time**: how many subagents may run at once (default 1). A launch beyond that is not refused: it waits for a free place and starts when one of the running subagents finishes, in the order the launches were made. The agent that launched it gets its answer as usual, however long the subagent works: the harness's **Tool call time limit** is not for a launch. One that launched it in the background is told it waits. `list_agents` shows it as waiting for a free place, and stopping the agent that launched it cancels it. A subagent whose launch could never start, because every place is held by its own caller or by agents that are themselves waiting, is refused with the reason. The harness's **Running-at-once limit applies to** (**Subagents**, advanced) says what the number is counted for: the swarm, each root agent's tree, or each agent that launches. With the last, a subagent can launch one of its own even with one at a time, when the harness's **Delegation depth** is above 1.
- **In all**: how many subagents the swarm launches, one after another (default 4). A launch that waits for a place counts. The harness refuses the next one at once. **No limit in all** takes the number away: agents launch as many as they need, for as long as they work.
- **Let agents stop subagents of the swarm that they did not launch**. An agent can always stop the subagents it launched.

An agent chooses whom to launch by reading the launch tool's description, which lists the launchable agents with their **description for agents** (see [Agents](agents.md#the-agent-form)). Each agent is listed by a code made from its name, such as `explore` for Explore; when two agents' names give the same code, the second gets a number (`explore-2`), so give agents distinct names to keep their codes plain. Each running instance gets a unique name, such as `coder-1`, and `list_agents` lists them with their status.

### Memory

A table with one row per agent and one column per kind of shared memory. Each cell is **None**, **Read**, **Write**, or **Read & Write**. An agent added to a swarm starts with full access to every memory.

| Memory | Read gives | Write gives |
|---|---|---|
| **Full Context** | `read_context`: load another agent's whole context. The harness checks first whether it fits, compacting the reader's conversation if needed | `write_context`: hand one's own context to another agent; `reset_context` returns an agent to its original context |
| **Compacted Context** | `read_compacted_context`: the same, summarized, for when the whole context does not fit | `write_compacted_context`, and `reset_context` |
| **Dialogue** | `read_dialogue`: another agent's visible conversation, with tool calls named but not shown | Nothing: an agent writes its dialogue by speaking |
| **Episodic Memory** | `memory_read`: a key-value memory that lasts as long as the swarm. Readers are told of every change, and new agents start with it | `memory_write`, `memory_delete` |
| **Plans** | `read_plans`: the other agents' plans and goals | Setting one's own plan with a planning tool such as `todo_write` |

Every agent can list the swarm's agents, so listing is not in the table.

## Saving and tools

**Confirm** or the close button saves. Because a swarm's settings need tools (`subagent`, `wait_agent`, `interrupt_agent`, `send_message`, `list_agents`, the memory tools…), saving checks each agent: when an agent lacks a tool its swarm asks of it, a dialog lists the missing tools per agent, and **Add Tools** adds them. **Confirm** on a saved swarm asks even when nothing in the swarm changed, since its agents may have.

## Patterns

- **Single agent**: one agent, defaults. The simplest harness node.
- **Lead and workers**: a lead that starts, and worker agents that do not, launchable as subagents. Raise **At the same time** to let workers run in parallel, and **In all** to allow more tasks.
- **Peers**: several agents that all start, with messages on, sharing Episodic Memory and Plans.

A swarm runs inside a [harness](harnesses.md); the harness shows, read-only, what it inherits from each of its swarms.
