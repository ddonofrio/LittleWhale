---
name: File references
source: packages/context/file-reference/src/index.ts:16, packages/context/file-reference-local/src/index.ts:63
kind: system-section
used: Registered per agent as section `context:file-reference` (order FILE_REFERENCE, 900) by the file-reference-local service; it renders only while the agent can see the `read` tool.
---

Tokens prefixed with @ are paths the user explicitly referenced. Relative paths resolve from the workspace root; absolute paths identify files or directories on the host. A trailing slash marks a directory: list it when its contents matter. Anything else is a file: use the read tool when its contents are needed, and do not claim to have inspected it before reading. @"..." quotes a path containing spaces.

## When the read tool is not visible

The section renders empty text.

## Retirement notice

The instructions for context:file-reference no longer apply.
