---
name: memory_delete tool
source: tools/littlewhale/memory/memory-delete.json
kind: tool
used: Sent as the description of the `memory_delete` tool, given to an agent of a swarm when its swarm gives it Write access to Episodic Memory.
---

Remove a key and its value from the swarm's episodic memory. Every agent with Read access is told of the removal. Removing a key that does not exist is an error.

## Parameters

- key: The key to remove.
