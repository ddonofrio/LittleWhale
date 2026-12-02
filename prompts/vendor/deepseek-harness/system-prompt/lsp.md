---
name: LSP tool guidance
source: packages/lsp/tool-lsp/src/index.ts:52, packages/lsp/tool-lsp/src/index.ts:102
kind: system-section
used: Registered as section `tool:lsp` (order TOOL_LSP, 2200) by the tool-lsp plugin whenever the lsp tool is registered.
---

Use search/read for ordinary navigation. Use lsp when textual matches are ambiguous or before a change requires precise definitions, implementations, or references. Positions are one-based line and character (UTF-16) at the cursor; an off-symbol position may return no results. findReferences always includes the declaration.

## Retirement notice

The lsp tool is no longer available. Its guidance no longer applies.
