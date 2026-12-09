---
name: set_reasoning_effort tool
source: tools/littlewhale/agents/set-reasoning-effort.json
kind: tool
used: Sent as the description of the `set_reasoning_effort` tool, given to an agent of a swarm when its swarm lets agents set their own reasoning effort and one of the agent's models offers more than one level.
---

Set your own reasoning effort to one of the levels your current model supports, listed below. The change applies from your next step and lasts until you set it again or switch models, which returns to that model's configured level. Raise it for a step that needs careful thought and lower it for routine work. You cannot set another agent's effort.

The harness appends the levels of your current model here, the current one marked.

## Parameters

- effort: One of the levels listed in this tool's description, such as low, medium, or high.
