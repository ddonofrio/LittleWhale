---
name: read_compacted_context tool
source: tools/littlewhale/memory/read-compacted-context.json
kind: tool
used: Sent as the description of the `read_compacted_context` tool, given to an agent of a swarm when its swarm gives it Read access to Compacted Context.
---

Load another agent's context compacted into a summary: what it was asked, what it did and found, and what is left. It is far smaller than the whole context, so prefer it when read_context fails for size or when the summary is enough. The other agent's own conversation is not changed.

## Parameters

- agent: The name of the agent whose compacted context to load, as list_agents gives it.
