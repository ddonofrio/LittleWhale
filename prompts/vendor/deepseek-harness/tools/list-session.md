---
name: list_session tool
source: packages/session-query/tool-session-list/src/index.ts:50, packages/session-query/tool-session-list/src/index.ts:15
kind: tool
used: Registered by the opt-in tool-session-list plugin so the model can list non-subagent sessions in the runtime.
---

List non-subagent sessions by latest human prompt time, newest first, then by ID. Returns IDs, available titles, and ISO creation and update times. Missing activity metadata uses creation time; unavailable titles are null.

## Parameters

- workspace_id: Workspace ID from list_workspace. Lists only its member sessions. Omit to list sessions in every workspace and outside all workspaces.
- archived: Return only archived sessions when true, otherwise only unarchived sessions. Defaults to false.
- limit: Maximum entries to return, from 1 to 100. Defaults to 20.
- offset: Number of matching entries to skip. Defaults to 0.
