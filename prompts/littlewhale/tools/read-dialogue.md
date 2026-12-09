---
name: read_dialogue tool
source: tools/littlewhale/memory/read-dialogue.json
kind: tool
used: Sent as the description of the `read_dialogue` tool, given to an agent of a swarm when its swarm gives it Read access to Dialogue.
---

Read another agent's dialogue: the visible text of its chat, in order, as written by the agent and by its user, who may be a person or another agent. Tool calls appear as one line naming the tool that was invoked, without arguments or results. Reasoning and the system prompt are left out. Use it to follow what an agent said and was told without loading its context.

## Parameters

- agent: The name of the agent whose dialogue to read, as list_agents gives it.
