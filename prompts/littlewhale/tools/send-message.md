---
name: send_message tool
source: tools/littlewhale/agents/send-message.json
kind: tool
used: Sent as the description of the `send_message` tool. Given to an agent of a swarm that lets agents message each other.
---

Send a message to another agent of this run, by the name list_agents shows, such as lead or coder-1. A working agent reads it at its next step; an idle agent starts working on it. Use it to give a subagent more context, to answer an agent that asked you something, or to hand over a result. Returns a delivery confirmation, not a reply: a reply arrives later as a message to you.

## Parameters

- agent: The name of the agent, as list_agents shows it.
- message: The message to deliver.
