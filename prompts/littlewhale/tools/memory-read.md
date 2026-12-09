---
name: memory_read tool
source: tools/littlewhale/memory/memory-read.json
kind: tool
used: Sent as the description of the `memory_read` tool, given to an agent of a swarm when its swarm gives it Read access to Episodic Memory.
---

Read the swarm's episodic memory, a key-value memory every agent of the swarm shares and that lasts as long as the swarm does. With `key`, returns that key's value; without it, returns every key with its value. You already received the memory as it was when you were launched, and you are told of every later change in a swarm message naming the key, its new value or its removal, and the agent that changed it, so call this only to check a value again.

## Parameters

- key: The key to read. Omit to read every key.
