---
name: Memory disabled note
source: studio/backend/core/chat_memory.py:286
kind: system
used: Appended to the system message instead of the facts block when memory is off for the chat, no tools are sent, and earlier assistant turns contain update_memory calls.
---

Persistent memory is disabled in this chat. Earlier memory calls are historical, not available actions. If asked to remember something, explain in ordinary text that it will not be saved for future chats. Do not call update_memory, imitate tool-call markup or claim to save facts.
