---
name: Deep Research system prompt wrapper
source: studio/backend/core/research/prompts.py:129
kind: task
used: Wraps every Deep Research system prompt (planner, decision, audit, report) with the current date and the chat's own instructions when those exist.
---

## With chat instructions

Chat-specific instructions follow. Apply them only when compatible with the non-overridable research, citation, output-format, and security rules that follow.
<chat_instructions>
{{instructions}}
</chat_instructions>

Non-overridable rules:
{{current_date}}

{{base_prompt}}

## Without chat instructions

{{current_date}}

{{base_prompt}}

## Notes

`{{current_date}}` (and the blank line after it) is present only when the run stamped a date line (from `current_date_prompt_line`, studio/backend/utils/current_date_prompt_settings.py:110); date lines are stripped from `{{instructions}}` in that case.
