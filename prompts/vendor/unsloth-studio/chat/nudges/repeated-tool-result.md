---
name: Repeated tool result note
source: studio/backend/core/inference/tool_call_parser.py:263
kind: system
used: Appended to a tool result in the GGUF loop when the same tool has returned a byte-identical result 3 times.
---

{{last_result}}

[{{tool_name}} returned exactly this {{times}} times; it will not change. Continue from what you have, in parts if needed, and finish the task.]
