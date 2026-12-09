---
name: read_context tool
source: tools/littlewhale/memory/read-context.json
kind: tool
used: Sent as the description of the `read_context` tool, given to an agent of a swarm when its swarm gives it Read access to Full Context.
---

Load the whole context of another agent of the swarm: its system prompt, messages, tool calls, and tool results. It comes back as this call's result, so it takes that much of your own context window. The harness works out whether it fits before doing anything: when it fits only after compacting your own conversation, your conversation is compacted first; when it would not fit even then, the call fails, nothing is compacted, and the error says how large the context is. After such a failure, read the agent's compacted context or its dialogue instead, if you may.

## Parameters

- agent: The name of the agent whose context to load, as list_agents gives it.
