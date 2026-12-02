---
name: Apply-patch tool guidance
source: packages/fs/tool-fs/src/apply-patch.ts:18
kind: system-section
used: Registered as section `tool:apply_patch` (order TOOL_APPLY_PATCH, 1350) by the tool-fs plugin; renders only while the apply_patch tool is visible to the agent.
---

Prefer apply_patch over separate edit calls for changes across files or separated regions. Give every hunk enough surrounding context lines to match one place in the current file. The whole patch is checked first (syntax, hunk matching, missing files) and a rejected patch changes nothing; once applying starts, operations run in order, stop at the first failure, and are not rolled back, so re-read affected files before retrying when needed.

## When the apply_patch tool is not visible

The section renders empty text (no custom retirement notice; the default notice from `admission-notices.md` applies).
