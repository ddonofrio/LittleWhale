---
name: team_task_create tool
source: packages/team/tool-agent-team/src/index.ts:118
kind: tool
used: Registered by the tool-agent-team plugin while the agent belongs to an agent team, so it can add a task to the shared Team task board.
---

Create one unowned pending task on the shared Team task board.

## Parameters

- subject: Concise task title.
- description: Complete task details and acceptance criteria.
- blocked_by: Task ids that must complete first.
- write_scopes: Advisory file or directory prefixes relative to the workspace root; no absolute paths or ".." segments. Omit or pass [] if no workspace files will be modified.
