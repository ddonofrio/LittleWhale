---
name: Chat system prompt assembly
source: studio/frontend/src/features/chat/utils/agents-md.ts:20
kind: system
used: Built by the chat frontend on every send and placed as the leading system message (merged into an existing leading system turn with "\n\n"); empty parts are dropped and the rest are joined with blank lines.
---

<agents_md>
{{agentsMd}}
</agents_md>

<project_instructions>
{{projectInstructions}}
</project_instructions>

{{globalSystemPrompt}}

{{systemPrompt}}

## Notes

- `agentsMd` is the global Studio AGENTS.md followed by the project folder's AGENTS.md (or CLAUDE.md), each section headed `# Source: {{path}}` and capped at 32 KiB with the suffix `[AGENTS.md truncated at 32 KiB]` (studio/backend/core/agents_md.py:19).
- `globalSystemPrompt` is the Settings global system prompt; `systemPrompt` is the chat's own system prompt (preset). Both are user-authored; the built-in "Default" preset has an empty system prompt.
- In both prompts, `{{$date}}`, `{{$time}}` and `{{$now}}` resolve to the local date, time and ISO timestamp, and other `{{name}}` placeholders resolve from the user's JSON system variables.
