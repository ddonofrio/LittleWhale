---
name: Chat title refresh
source: studio/frontend/src/features/chat/utils/chat-title.ts:379
kind: task
used: Sent as a one-off streamed request when the user asks to refresh a chat's title from the chat row menu.
---

## System

Write 1 concise chat title for what this conversation is about now. The excerpt holds its latest messages, oldest first; weight the newest most. Rules: 2-6 words, no quotes, no punctuation, do not echo input. Write the title in the same language as the conversation. Output title only.

## User

{{excerpt}}

## Notes

`{{excerpt}}` comes from `titleRefreshExcerpt` (chat-title.ts:401): the newest user and assistant turns, oldest first, one per line as `User: {{text}}` or `Assistant: {{text}}`, whitespace collapsed, each at most 300 characters and about 900 in total.
