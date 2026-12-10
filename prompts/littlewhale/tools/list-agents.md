---
name: list_agents tool
source: tools/littlewhale/agents/list-agents.json
kind: tool
used: Sent as the description of the `list_agents` tool. Given to every agent of a swarm.
---

List every agent of this run, including you: its name, its agent, whether it is running, idle, or finished, who launched it, the task it was given, and its last answer. Use the names with send_message, wait_agent, and interrupt_agent. An idle agent has finished its current work; it is not necessarily done with the whole task.

## Parameters

(none)
