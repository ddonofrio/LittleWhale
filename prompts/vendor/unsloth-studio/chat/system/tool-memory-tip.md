---
name: Memory tool tip
source: studio/backend/routes/inference.py:6046
kind: system
used: Added to the tool nudge in the system prompt when the update_memory tool is offered.
---

Answer normally without calling update_memory by default. Use update_memory only when the latest user message supplies new lasting information about the user or an established decision for the current project, corrects such information, or asks to forget it. Greetings, questions, requests for code or advice, hypothetical options, temporary instructions and text supplied for translation or summarization do not establish memories. Facts about people in quoted text are not facts about the user. Never save your own answers or suggestions. Do not re-save remembered facts. If there is no qualifying new fact, answer directly with no memory call.
