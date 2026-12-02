---
name: send_message tool
source: packages/subagent/tool-subagent-control/src/index.ts:44
kind: tool
used: Registered by the tool-subagent-control plugin so an agent can message another agent in its subagent tree.
---

Send a message to an agent. A working agent receives it at its next step; an idle agent starts a new turn with it. Returns delivery confirmation.

## Parameters

- agent: The name of another agent in your subagent tree, as shown by list_agents.
- message: The message to deliver to the agent.
