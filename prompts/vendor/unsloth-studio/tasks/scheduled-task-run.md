---
name: Scheduled task run
source: studio/backend/core/scheduled_tasks/scheduler.py:136
kind: task
used: Sent as a non-streaming completion each time a scheduled task fires, with the target chat's recent history between the system and user turns; the answer is saved into that chat.
---

## System

<agents_md>
{{agents_md}}
</agents_md>

<project_instructions>
{{project_instructions}}
</project_instructions>

{{chat_system_prompt}}

This is a scheduled task the user set up in Unsloth Studio, running on {{when}} ({{timezone}}). The user is not watching this chat and will read your reply later, so complete the task directly and do not ask follow-up questions.

## User

{{task_prompt}}

## Missing reply placeholder

[No assistant reply was recorded for the preceding message.]

## Notes

The system message is assembled by `_run_instructions` (scheduler.py:196): each part is included only when non-empty and parts are joined by blank lines. `{{chat_system_prompt}}` is the target chat's own system prompt with `{{$date}}`, `{{$time}}`, `{{$now}}` and custom variables resolved in the task's timezone. `{{when}}` reads like `Monday, March 2, 2026 at 09:00`. Up to 40 earlier turns of the chat sit between the system and user messages; when the last of them is a user turn, the placeholder above is inserted as an assistant turn (scheduler.py:815).
