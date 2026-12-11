---
name: interrupt_agent tool
source: tools/littlewhale/agents/interrupt-agent.json
kind: tool
used: Sent as the description of the `interrupt_agent` tool. Given to an agent of a swarm that lets agents launch subagents.
---

Stop the current work of a subagent you launched; with your swarm's permission, also another agent's subagent. Agents that started with the swarm are never stopped. The subagent keeps its conversation and the messages queued for it: send_message gives it new work later. Stop a subagent that is going the wrong way or whose work is no longer needed.

## Parameters

- agent: The name of the subagent, as list_agents shows it.
