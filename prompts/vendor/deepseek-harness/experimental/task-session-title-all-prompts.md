---
name: Session title from all human messages
source: packages/experimental/session-title-all-prompts-llm/src/index.ts:83, packages/experimental/session-title-all-prompts-llm/src/index.ts:100
kind: task
used: Sent as a standalone LLM call by the session-title-all-prompts-llm provider to (re)generate a session title from every human message.
---

## System prompt (always)

Create a concise title for an AI coding-assistant session from the supplied human messages.
Return only the title on one line, **in plain text of natural language**, with no quotes, prefix, explanation, Markdown, XML, or terminal control codes. No code is allowed.
Use the language of the messages.
Aim for about {{targetWords}} words in non-CJK languages or {{targetCjkCharacters}} CJK characters.
If the messages give little to name, still return a short best-effort title, such as Greeting, instead of explaining.

## System prompt: appended when a provider-generated current title exists

An existing title is supplied as currentTitle. If it still accurately describes the main topic or task, return it exactly unchanged.
Follow-up questions, additional details within the same topic, acknowledgements such as "thanks", and requests to continue do not by themselves justify a title change.
Do not reword, polish, shorten, or replace synonyms in an adequate title. Keeping its exact wording takes priority over the target length.
Change the title only when the messages materially change or expand the main topic or task so that the existing title is no longer accurate.

## User input: when no current title exists

Generate the session title from this JSON array of human messages:
{{JSON.stringify(messages)}}

## User input: when a provider-generated current title exists

Update the session title from this JSON object:
{{JSON.stringify({ currentTitle, messages })}}

## Placeholders

{{targetWords}}: configured target word count for non-CJK titles.
{{targetCjkCharacters}}: configured target character count for CJK titles.
