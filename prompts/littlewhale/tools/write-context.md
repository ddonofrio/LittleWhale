---
name: write_context tool
source: tools/littlewhale/memory/write-context.json
kind: tool
used: Sent as the description of the `write_context` tool, given to an agent of a swarm when its swarm gives it Write access to Full Context.
---

Hand your own whole context to another agent of the swarm, so it continues from where you are. A running agent's conversation is replaced by yours from its next step. An agent that is not running keeps your context for when it is next launched; the result says that it is not active and will start from your context. The agent's own system prompt and tools stay its own. Use reset_context to give an agent back its original context.

## Parameters

- agent: The name of the agent that receives your context, as list_agents gives it.
