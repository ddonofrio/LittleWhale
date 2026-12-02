---
name: Write tool guidance
source: packages/fs/tool-fs/src/write.ts:63
kind: system-section
used: Registered as section `tool:write` (order TOOL_WRITE, 1200) by the tool-fs plugin; renders only while the write tool is visible to the agent.
---

## When the edit tool is also visible

Read an existing file before overwriting it with write and prefer edit for targeted changes.

## When the edit tool is not visible

Read an existing file before overwriting it with write.

## When the write tool is not visible

The section renders empty text.

## Retirement notice

The write tool is no longer available. Its guidance no longer applies.
