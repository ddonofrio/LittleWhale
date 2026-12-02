---
name: Subagent delegation guidance
source: packages/subagent/tool-subagent/src/index.ts:370
kind: system-section
used: Registered as section `tool:{{toolName}}` (order TOOL_SUBAGENT, 2800) by each tool-subagent mount outside the coding-pair preset; only the alphabetically first visible delegation tool (e.g. `subagent` before `subagent_fork`) renders it, once its provider is mounted.
---

Start independent delegations with {{names}} together in one assistant message and continue useful work while they run. The concurrency limit of all the subagents is {{maxActiveSubagents}}. When only waiting for their results remains, end your turn instead of sleeping or polling; the next result starts a new turn. Collect the subagent results required to complete the task before giving the user a final answer.

Bash, formatters, code generators, and scripts can overwrite concurrent edits without conflict detection; coordinate their changes explicitly. The agent integrating the work must review the final diff and run relevant tests.

## When the provider is not mounted or another delegation tool owns the section

The section renders empty text.

## Retirement notice

The {{toolName}} tool is no longer available. Its instructions no longer apply.

## Placeholders

{{toolName}}: the configured tool name (default `subagent`).
{{names}}: the visible delegation tool names, sorted and backquoted, joined with ` or `, e.g. `` `subagent` or `subagent_fork` ``.
{{maxActiveSubagents}}: the Host's limit on concurrently active subagents.
