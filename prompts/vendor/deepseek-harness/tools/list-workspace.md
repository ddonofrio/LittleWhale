---
name: list_workspace tool
source: packages/session-query/tool-session-list/src/index.ts:25, packages/session-query/tool-session-list/src/index.ts:15
kind: tool
used: Registered by the opt-in tool-session-list plugin so the model can list workspaces in the runtime.
---

List workspaces in registry order, including empty workspaces. Returns IDs, titles, paths, and creation and update times.

## Parameters

- limit: Maximum entries to return, from 1 to 100. Defaults to 20.
- offset: Number of matching entries to skip. Defaults to 0.
