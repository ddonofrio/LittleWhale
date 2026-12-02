---
name: Current date line
source: studio/backend/utils/current_date_prompt_settings.py:115
kind: system
used: Prepended to the system prompt of interactive chats (not API-key callers) when "Include current date in prompt" is on (the default); an existing date line is refreshed instead of duplicated.
---

The current date is {{YYYY-MM-DD}}.

## With a system prompt

{{date_line}}

{{system_prompt}}

## Without a system prompt

{{date_line}}

## Notes

When there is no system prompt, Studio only adds a system turn if the model's chat template renders one safely, and then carries the template's own default system text after the date line (studio/backend/routes/inference.py:7010).
