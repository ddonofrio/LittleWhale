---
name: Starved tool result note
source: studio/backend/core/inference/tool_call_parser.py:253
kind: system
used: Appended to a tool result in the GGUF loop when the context window has no room left for that result.
---

{{result}}

[No room in the window for this result, so {{tool_name}} returned nothing usable. Re-reading will not help. Continue from what you have, and deliver the work in parts if it will not fit at once.]
