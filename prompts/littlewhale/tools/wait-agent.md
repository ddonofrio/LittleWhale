---
name: wait_agent tool
source: tools/littlewhale/agents/wait-agent.json
kind: tool
used: Sent as the description of the `wait_agent` tool. Given to an agent of a swarm that lets agents launch subagents or message each other.
---

Wait until one of the named agents finishes its current work, or until a message arrives for you, or until the timeout passes; with no names, wait for any subagent you launched. Returns the agents that finished, each with its last answer, or says the wait timed out. An agent that is already idle returns at once. Do not wait when you have other work to do: a subagent launched in the background reports to you by itself.

## Parameters

- agents: Names of the agents to wait for, as list_agents shows them; omit to wait for any subagent you launched.
- timeout_ms: How long to wait, in milliseconds, from 10000 through 3600000. Defaults to 30000.
