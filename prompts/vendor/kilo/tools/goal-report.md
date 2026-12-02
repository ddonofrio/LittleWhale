---
name: Goal report tool
source: packages/opencode/src/kilocode/session/goal/tool.ts:57
kind: tool
used: Sent as the description of the `goal_report` tool so the root worker of an active Goal can report it complete or blocked.
---

Report this active Goal as complete or blocked, with a concrete reason based on your work. This is your report, not independent verification. Only the Goal's root worker may report. A scheduled wait is not a blocker: when a wakeup, a cron task, or a background process can carry the goal forward, schedule it and the goal suspends until it fires instead of ending the goal. Report blocked only when no scheduled wait can help. Report after finishing work, then give your final response without further actions. The report is saved after the turn finishes; Stop, errors, or a replaced goal can invalidate it. This tool does not grant permission or change scope.

## Parameters

- status: (no description; one of complete, blocked)
- reason: (no description)
