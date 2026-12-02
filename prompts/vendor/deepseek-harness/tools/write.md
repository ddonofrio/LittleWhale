---
name: write tool
source: packages/fs/tool-fs/src/write.ts:74, packages/fs/tool-fs/src/sandbox.ts:60, packages/sandbox/sandbox/src/escalation.ts:129
kind: tool
used: Tool schema sent to the model when tool-fs is loaded with the write tool enabled.
---

Create or fully replace a UTF-8 text file.

## Parameters

- file_path: Path to write, resolved by the filesystem backend. Provide `file_path` before `content` in the arguments.
- content: Full UTF-8 text content to write.
- sandbox_permissions (when a confining sandbox filesystem is mounted): The narrowest wider sandbox mode for a one-shot retry of the exact operation the sandbox just denied; the retry asks the user for approval. (one of: workspace-write, danger-full-access)
- justification (when a confining sandbox filesystem is mounted): Required with sandbox_permissions: one sentence for the user explaining why this exact file operation needs the wider access. Use the language of the user’s current request.
