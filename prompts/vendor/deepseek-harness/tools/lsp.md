---
name: lsp tool
source: packages/lsp/tool-lsp/src/index.ts:109
kind: tool
used: Tool schema sent to the model when the tool-lsp plugin is loaded.
---

Query a language server for precise code navigation. operation is one of goToDefinition, findReferences, goToImplementation, hover. line and character are one-based UTF-16 cursor coordinates. findReferences includes the declaration.

## Parameters

- operation: goToDefinition, findReferences, goToImplementation, or hover. (one of: goToDefinition, findReferences, goToImplementation, hover)
- file_path: The source file to query, relative to the workspace or absolute.
- line: One-based line of the cursor.
- character: One-based UTF-16 column of the cursor.
