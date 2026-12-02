---
name: Scheduled wakeup and cron resume message
source: packages/opencode/src/kilocode/wakeup/resume.ts:13
kind: task
used: Sent as a synthetic user message to resume a session when a wakeup or cron task the agent scheduled earlier fires.
---

## Cron task

[scheduled cron task] {{info.prompt}}

(No user is present. You scheduled this recurring task yourself as {{info.id}}, due {{new Date(info.dueAt).toISOString()}}.)

## Wakeup

[scheduled wakeup] {{info.prompt}}

(No user is present. You scheduled this wakeup yourself as {{info.id}}, due {{new Date(info.dueAt).toISOString()}}.)
