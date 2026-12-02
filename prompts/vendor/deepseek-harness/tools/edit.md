---
name: edit tool
source: packages/fs/tool-fs/src/edit.ts:86, packages/fs/tool-fs/src/sandbox.ts:60, packages/sandbox/sandbox/src/escalation.ts:129
kind: tool
used: Tool schema sent to the model when tool-fs is loaded with the edit tool enabled.
---

Edit an existing UTF-8 text file by replacing literal text.

## Parameters

- file_path: Path to edit, resolved by the filesystem backend. Provide `file_path` before `old_string` and `new_string` in the arguments.
- old_string: Literal text to replace.
- new_string: Literal replacement text. Use an empty string to delete the match.
- replace_all: Replace all matches. Defaults to false; when false, old_string must appear exactly once.
- sandbox_permissions (when a confining sandbox filesystem is mounted): The narrowest wider sandbox mode for a one-shot retry of the exact operation the sandbox just denied; the retry asks the user for approval. (one of: workspace-write, danger-full-access)
- justification (when a confining sandbox filesystem is mounted): Required with sandbox_permissions: one sentence for the user explaining why this exact file operation needs the wider access. Use the language of the user’s current request.
