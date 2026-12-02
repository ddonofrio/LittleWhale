---
name: schedule_edit tool
source: packages/schedule/tool-schedule/src/index.ts:441, packages/schedule/tool-schedule/src/index.ts:213
kind: tool
used: Registered by the tool-schedule plugin so the model can update, pause, resume, or delete a scheduled task.
---

Update, pause, resume, or delete one scheduled task by id. Deleting does not retract queued messages.

## Parameters

- id: Task id.
- action (one of: update, delete): update applies the provided fields, at least one; delete removes the task.
- title: Task name of at most 120 characters in the user's language: action plus object. Omit timing, status, ids, and bracketed suffixes.
- prompt: New instruction delivered at each occurrence.
- rrule: New recurrence in the schedule_create rrule format.
- target (one of: this_session, new_once, new): Omit to retain the destination and its creation settings. Providing target replaces them; new_once reserves a different Session. New targets capture this Session's working directory and preset. Choices are the same as schedule_create.
- active: false pauses the task; true resumes only if its timing has a future occurrence. Otherwise provide a new rrule.
- expectedUpdatedAt: updatedAt from the latest result that returned this task; if the task changed after that result, the result is schedule_conflict and nothing changes.
