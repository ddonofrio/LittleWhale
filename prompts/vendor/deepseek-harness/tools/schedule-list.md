---
name: schedule_list tool
source: packages/schedule/tool-schedule/src/index.ts:400, packages/schedule/tool-schedule/src/index.ts:208
kind: tool
used: Registered by the tool-schedule plugin so the model can list scheduled tasks on the Host.
---

List scheduled tasks, including tasks created from other sessions. Active tasks come first, ordered by scheduledAt.

## Parameters

- active: true for active tasks only; false for paused and ended tasks only; omitted for all tasks.
- limit: Page size from 1 to 500; defaults to 100.
- offset: Number of tasks to skip; defaults to 0.
