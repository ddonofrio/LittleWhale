---
name: Grep tool guidance
source: packages/fs/tool-fs-search/src/grep.ts:277
kind: system-section
used: Registered as section `tool:grep` (order TOOL_GREP, 1500) by the tool-fs-search plugin; renders only while the grep tool is visible to the agent.
---

## When the read tool is also visible

Use the grep tool — not shell grep or rg — to search file contents. Use read on a matched file when you need surrounding context.

## When the read tool is not visible

Use the grep tool — not shell grep or rg — to search file contents.

## When the grep tool is not visible

The section renders empty text.

## Retirement notice

The grep tool is no longer available. Its guidance no longer applies.
