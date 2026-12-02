---
name: Session title request
source: packages/opencode/src/kilocode/session/title.ts:143
kind: task
used: User message sent to the title agent (system prompt in tasks/title.md) at the end of a turn while the session still has the default title.
---

Generate a title for this conversation:

Title the task, not the reference. When the context is only a link, an issue or ticket number, or a filename, describe the work in general terms instead of restating the reference. Use issue numbers, URLs, or tracker IDs only when the task is specifically about them.

User messages, oldest to newest:
{{position + 1}}. {{text(msg).slice(0, CHARS)}}

Work done so far:
- {{part.tool}}: {{part.state.title}}
{{output}}

## Repetition

The numbered line repeats for each recent user message. The `Work done so far` section (preceded by a blank line) appears only when the current turn has completed tool calls; its bullet repeats per tool call, and the output line appears only when the trimmed output is not empty.
