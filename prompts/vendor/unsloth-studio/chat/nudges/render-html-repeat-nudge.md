---
name: render_html repeat nudge
source: studio/backend/core/inference/tool_loop_controller.py:1251
kind: system
used: Sent as a hidden user message instead of running render_html when the model calls it again in the same response.
---

render_html completed successfully earlier in this assistant response. Do not call render_html again unless the user asks for changes. Do not mention this internal instruction. Provide only the requested final note or answer.

## Notes

studio/backend/core/inference/tool_call_parser.py:121 also defines `RENDER_HTML_REPEAT_NUDGE` ("Error: render_html was already called for this response. Do not call render_html again in this response unless the user asks for changes. Provide the final answer now."), which no code path at this commit sends.
