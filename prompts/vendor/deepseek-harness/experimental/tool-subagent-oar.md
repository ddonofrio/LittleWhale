---
name: subagent_oar
source: packages/experimental/tool-subagent-oar/src/index.ts:35
kind: tool
used: Offered to the model when the experimental-tool-subagent-oar plugin is loaded, to delegate a task to a configured external agent runtime (tool name configurable via toolName, default subagent_oar).
---

Delegate a self-contained task to a configured external agent. Choose its runtime for each call. The child works in its own context and does not see this conversation. This tool returns the child's name; a later completion notice includes its final answer. The child does not accept follow-up messages. Start independent tasks together and continue useful work while they run. When only waiting for their results remains, end your turn instead of polling.

## Parameters

- runtime: Configured external runtime for this task. (one of: {{configured runtime aliases}})
- description: A short description of the delegated task, for display.
- name: Optional short name for the subagent, unique among the subagents you create: lower-case letters, digits, and hyphens, starting with a letter, at most 32 characters; lead is reserved for the root agent. Omitted names default to agent-1, agent-2, and so on.
- prompt: The complete, self-contained task. Include all context the external agent needs.

## Placeholders

{{configured runtime aliases}}: the keys of the plugin's `providers` config map.
