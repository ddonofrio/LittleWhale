---
name: Subagent delegation depth limit
source: packages/subagent/tool-subagent/src/index.ts:385
kind: context
used: Registered as runtime context `tool:{{toolName}}:depth` (order SUBAGENT_DELEGATION, 120) by each tool-subagent mount outside the coding-pair preset; renders only when the agent has reached the maximum delegation depth for that tool.
---

Delegation depth for `{{toolName}}`: current {{depth}}, maximum {{maxDepth}}, remaining levels 0. Do not call `{{toolName}}` at this depth; carry out the work directly.

## Below the maximum depth, without a depth limit, or when the tool is not visible

The context renders empty text.

## Placeholders

{{toolName}}: the configured delegation tool name (default `subagent`).
{{depth}}: the agent's current delegation depth.
{{maxDepth}}: the resolved maximum delegation depth.
