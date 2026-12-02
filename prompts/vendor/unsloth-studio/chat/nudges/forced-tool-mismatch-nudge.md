---
name: Forced tool choice mismatch nudge
source: studio/backend/core/inference/tool_loop_controller.py:1258
kind: system
used: Sent as a hidden user message instead of running a tool call that does not match the request's required tool_choice.
---

One earlier request to call tool '{{tool_name}}' in this batch was not executed because it does not match the required tool choice. Call the required tool instead.
