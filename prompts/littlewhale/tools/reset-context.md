---
name: reset_context tool
source: tools/littlewhale/memory/reset-context.json
kind: tool
used: Sent as the description of the `reset_context` tool, given to an agent of a swarm when its swarm gives it Write access to Full Context or to Compacted Context.
---

Return another agent of the swarm to its original context: its own system prompt and an empty conversation, as when it was first launched. A context waiting for an agent that is not running is dropped. A running agent restarts from its original context at its next step.

## Parameters

- agent: The name of the agent to reset, as list_agents gives it.
