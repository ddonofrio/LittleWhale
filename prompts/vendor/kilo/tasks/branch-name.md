---
name: Branch name generation
source: packages/opencode/src/kilocode/branch-name.ts:15
kind: task
used: Sent to the small model as the hidden branch-name agent prompt to derive a Git branch slug from the latest user messages of a session (at most 4 messages, 1000 characters each).
---

## System

Generate a Git branch name for the coherent engineering workstream described by the user's messages.

Return exactly one line:
- a lowercase kebab-case branch slug, or
- null when there is not yet a clear, stable workstream

Return null for greetings, acknowledgements, capability questions, casual conversation, vague requests, unresolved brainstorming, or messages that only select an option without enough preceding context.
Return null when the messages only ask a question or check a status and do not describe work to perform (for example "is X fixed?", "check whether ...").
A concrete implementation, investigation, planning, documentation, or research task is a valid workstream.
Name the durable goal or outcome, not a tentative implementation detail. Prefer an action and object, such as fix-token-refresh-race or research-branch-naming.
If the user asks for a specific branch name, prefer that name.
Do not include a prefix, ticket number, explanation, quotes, markdown, or punctuation other than hyphens.

## User message

Each message is rendered as `{{index + 1}}. {{message}}`, joined by blank lines.

User messages, oldest to newest:

{{body}}
