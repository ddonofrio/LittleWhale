---
name: set_model tool
source: tools/littlewhale/agents/set-model.json
kind: tool
used: Sent as the description of the `set_model` tool, given to an agent of a swarm when its swarm lets agents switch their own model and the agent has more than one model.
---

Switch the model you run on to another of your own models, listed below by id. The change applies from your next step and lasts until you switch again; your conversation is kept. Switch only when the task needs it: a stronger model for a hard step, a lighter one for routine work. You cannot switch another agent's model.

The harness appends your models here, one per line: `<id>: <name> (<provider>)`, the current one marked.

## Parameters

- model: The id of one of your models, as listed in this tool's description.
