---
name: write_compacted_context tool
source: tools/littlewhale/memory/write-compacted-context.json
kind: tool
used: Sent as the description of the `write_compacted_context` tool, given to an agent of a swarm when its swarm gives it Write access to Compacted Context.
---

Hand your own context, compacted into a summary, to another agent of the swarm. It works as write_context does, with the summary in place of the whole context: a running agent's conversation is replaced from its next step, and an agent that is not running starts from the summary when it is next launched. Your own conversation is not compacted by this. Use reset_context to give an agent back its original context.

## Parameters

- agent: The name of the agent that receives your compacted context, as list_agents gives it.
