---
name: Disabled tool nudge
source: studio/backend/core/inference/tool_loop_controller.py:1263
kind: system
used: Sent as a hidden user message instead of running a call to a tool that is not enabled for the request.
---

One earlier request to call tool '{{tool_name}}' in this batch was not executed because that tool is not enabled for this request. Provide the final answer now without calling more tools.
