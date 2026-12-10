---
name: list_subagent_models tool
source: tools/littlewhale/agents/list-subagent-models.json
kind: tool
used: Sent as the description of the `list_subagent_models` tool. Given with the subagent tool when the harness lets a caller pick a subagent's model.
---

List the models you may run a subagent on, one per line: the id to pass as the subagent tool's model, the model's name, and its provider. Pick another model only when the task needs it; omit model to run a subagent on its own agent's model.

## Parameters

(none)
