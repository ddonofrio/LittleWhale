---
name: apply_patch tool
source: packages/fs/tool-fs/src/apply-patch.ts:26, packages/fs/tool-fs/src/sandbox.ts:60, packages/sandbox/sandbox/src/escalation.ts:129
kind: tool
used: Tool schema sent to the model when tool-fs is loaded with the applyPatch tool enabled.
---

Create, update, delete, or move UTF-8 text files with one patch; prefer it over multiple edit calls when a change spans several files or separated regions.

## Parameters

- input: Patch text: start with *** Begin Patch and end with *** End Patch. Use *** Add File: path with + lines; *** Update File: path, optionally followed by *** Move to: path, with @@ or @@ context and space-prefixed context, + added, or - removed lines; *** End of File anchors the last hunk to the file end. Use *** Delete File: path to delete. Paths are relative to the Session working directory.
- sandbox_permissions (when a confining sandbox filesystem is mounted): The narrowest wider sandbox mode for a one-shot retry of the exact operation the sandbox just denied; the retry asks the user for approval. (one of: workspace-write, danger-full-access)
- justification (when a confining sandbox filesystem is mounted): Required with sandbox_permissions: one sentence for the user explaining why this exact file operation needs the wider access. Use the language of the user’s current request.
