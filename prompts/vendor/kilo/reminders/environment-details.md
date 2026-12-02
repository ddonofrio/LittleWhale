---
name: Per-message environment details
source: packages/opencode/src/kilocode/editor-context.ts:39
kind: system
used: Appended as a synthetic text part to each user message (packages/opencode/src/kilocode/session/prompt.ts:500), preceded by two blank lines, with the editor context captured when the message was sent.
---



<environment_details>
Message time: {{timestamp(now)}}
Working directory: {{ctx.directory}}
Workspace root folder: {{ctx.worktree}}
Active file: {{ctx.activeFile}}
Visible files:
  {{f}}
Open tabs:
  {{f}}
</environment_details>

## Optional lines

Only `Message time` is always present. Each other line appears only when the editor context has that value; the `Visible files` and `Open tabs` lists repeat the indented line once per file.
