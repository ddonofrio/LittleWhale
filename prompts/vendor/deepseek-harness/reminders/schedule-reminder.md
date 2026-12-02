---
name: Scheduled reminder delivery
source: packages/schedule/schedule/src/domain.ts:1153, packages/schedule/schedule/src/domain.ts:1160, packages/schedule/schedule/src/domain.ts:1177, packages/schedule/schedule/src/runtime.ts:354
kind: context
used: Delivered as a follow-up user message to the target session's agent when a scheduled task (one-shot or recurring) comes due; due recurring tasks for the same target can be delivered together as a batch.
---

## Single reminder

[SCHEDULE REMINDER]
This is a scheduled message from the user
schedule_id_json: {{JSON.stringify(record.id)}}
occurrence_at: {{record.scheduledAt}}
reminder_prompt_json: {{JSON.stringify(record.prompt)}}

## Recurring reminder batch

[SCHEDULE REMINDER BATCH]
This is a scheduled message from the user
reminders_json: {{JSON.stringify(payload)}}

## Placeholders

{{record.scheduledAt}}: the ISO timestamp of the delivered occurrence.
{{JSON.stringify(record.prompt)}}: the reminder prompt the user scheduled, as a JSON string.
{{JSON.stringify(payload)}}: JSON array of `{ schedule_id, occurrence_at, reminder_prompt }` objects, one per due task.
