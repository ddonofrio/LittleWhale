---
name: memory_write tool
source: tools/littlewhale/memory/memory-write.json
kind: tool
used: Sent as the description of the `memory_write` tool, given to an agent of a swarm when its swarm gives it Write access to Episodic Memory.
---

Set a key of the swarm's episodic memory to a value: a new key is added, an existing one is replaced. Every agent with Read access is told of the change, and agents launched later start with it. Keep what the swarm should remember across agents and tasks: decisions, facts found, where things are. Keep keys short and stable, and values brief.

## Parameters

- key: The key to set: up to 128 characters.
- value: The value to keep under the key.
