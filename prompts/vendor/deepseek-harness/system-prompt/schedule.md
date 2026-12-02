---
name: Schedule tools guidance
source: packages/schedule/tool-schedule/src/index.ts:198, packages/schedule/tool-schedule/src/index.ts:366
kind: system-section
used: Registered as section `tool:schedule` (order TOOL_SCHEDULE, 2500) by the tool-schedule plugin; renders only while `schedule_create` or `schedule_edit` is visible to the agent.
---

Only create or modify scheduled tasks at the user's explicit request; prior explicit user authorization for the running scheduled task remains valid.

## When neither schedule_create nor schedule_edit is visible

The section renders empty text.
