---
name: read_plans tool
source: tools/littlewhale/planning/read-plans.json
kind: tool
used: Sent as the description of the `read_plans` tool, given to an agent of a swarm when its swarm gives it Read access to Plans.
---

Read the plans and goals the swarm's agents have set: each agent's goal, when it has one, and its plan as a list of steps with their status. With `agent`, returns that agent's; without it, returns every agent's that has one. Use it to see what the others are doing before you plan or launch work, so you do not repeat theirs.

## Parameters

- agent: The name of one agent, as list_agents gives it. Omit to read every agent's plans.
