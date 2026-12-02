---
name: Tool budget exhausted nudge
source: studio/backend/core/inference/tool_call_parser.py:132
kind: system
used: Added as a user message (or appended to the last user nudge) when the per-message tool-call limit is reached, before the final answer pass; same text in the GGUF, safetensors and hosted-provider loops (studio/backend/core/inference/studio_tool_loop.py:162).
---

You have used all available tool calls. Based on everything you have found so far, provide your final answer now. Do not call any more tools.
