---
name: Compacted session nudge
source: studio/backend/routes/inference.py:6774
kind: system
used: Appended to the system prompt nudge when the thread has a conversation archive and search_conversation is offered.
---

This conversation is long, so older turns have been removed from your context. The relevant ones are retrieved and shown to you automatically when that happens. If the user refers to something you cannot see, call search_conversation before answering. Never tell the user you have no record of an earlier turn, and never assume the conversation began where your visible context begins.
