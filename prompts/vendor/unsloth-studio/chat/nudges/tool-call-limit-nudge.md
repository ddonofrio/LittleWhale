---
name: Per-turn tool call limit nudge
source: studio/backend/core/inference/tool_loop_controller.py:1210
kind: system
used: Sent as a user message (or folded into the matching tool result) when a single model turn requests more tool calls than run per turn (8 for textual fallback calls in the GGUF loop).
---

{{count}} more tool call(s) in this batch were not executed because at most {{limit}} tool calls run per turn: {{name}} {{arguments}}; {{name}} {{arguments}}. {{follow_up}}

## follow_up (final pass)

Do not describe results you did not receive.

## follow_up (otherwise)

Call them again if you still need their results, and do not describe results you did not receive.

## follow_up (some skipped tools no longer available)

Do not retry {{unavailable_tools}}; these tools are no longer available. You may retry the skipped calls for {{retryable_names}} if you still need their results. Do not describe results you did not receive.

## Notes

In the last branch the "You may retry" sentence appears only when some skipped calls are retryable; tool names are comma-separated.
