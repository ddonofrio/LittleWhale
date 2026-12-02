---
name: Session title from the first human message
source: packages/session/session-title-first-prompt-llm/src/index.ts:83, packages/session/session-title-first-prompt-llm/src/index.ts:94, packages/session/session-title-llm/src/index.ts:252
kind: task
used: Sent as a standalone LLM call by the session-title-first-prompt-llm provider (purpose `session-title`) to name a session automatically from its first human message.
---

## System prompt

Create a concise title for an AI coding-assistant session from the supplied human messages.
Return only the title on one line, **in plain text of natural language**, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes. No code is allowed.
Use the language of the messages.
Aim for about {{targetWords}} words in non-CJK languages or {{targetCjkCharacters}} CJK characters.
If the messages give little to name, still return a short best-effort title, such as Greeting, instead of explaining.

## User message

Generate the session title from this JSON array of human messages:
{{JSON.stringify(messages)}}

## Placeholders

{{targetWords}}: the provider's configured target word count for non-CJK titles.
{{targetCjkCharacters}}: the provider's configured target character count for Chinese, Japanese, or Korean titles.
{{JSON.stringify(messages)}}: a one-element JSON array holding the session's first human message.
