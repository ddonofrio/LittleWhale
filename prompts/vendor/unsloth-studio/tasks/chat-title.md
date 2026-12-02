---
name: Chat title generation
source: studio/frontend/src/features/chat/utils/chat-title.ts:376
kind: task
used: Sent as a one-off streamed request after the first exchange of a new chat to name the thread, with thinking and tools off.
---

## System

Write 1 concise chat title summarizing the conversation topic, not the user's exact wording. Use the assistant reply as context when provided. Rules: 2-6 words, no quotes, no punctuation, do not echo input. Write the title in the same language as the conversation. Output title only.

## User

User: {{user}}
Assistant: {{assistant}}

## Notes

The user message is built in studio/frontend/src/features/chat/runtime-provider.tsx:1376. `{{user}}` is the first user message (plus a sample of a pasted-text attachment) clipped to 256 characters; `{{assistant}}` is the reply clipped to 384 characters, and the `Assistant:` line is omitted when there is no reply.
