---
name: Workflow tool guidance
source: packages/workflow/tool-workflow/src/index.ts:328
kind: system-section
used: Registered as section `tool:{{toolName}}` (order TOOL_WORKFLOW, 2600) by the tool-workflow plugin whenever the workflow tool is registered.
---

Use the {{toolName}} tool ONLY when the user explicitly asks for a workflow or for large multi-agent orchestration: you write a JavaScript script (the tool description documents the exact format) that fans work out across many subagents with phases and structured results. For one or two delegations, prefer plain subagent calls.

## Retirement notice

The {{toolName}} tool is no longer available. Its instructions no longer apply.

## Placeholders

{{toolName}}: the configured tool name (default `workflow`).
