---
name: Continue after running out of room while thinking
source: studio/backend/core/inference/tool_call_parser.py:297
kind: system
used: Appended as a user message, after an assistant turn holding the unfinished thought's tail, when a GGUF turn ends inside its reasoning at the length limit; the retry runs with thinking off.
---

You ran out of room while thinking, so nothing was produced. Stop thinking and act: call a tool or answer now. If it will not all fit, deliver the first part and continue after.
