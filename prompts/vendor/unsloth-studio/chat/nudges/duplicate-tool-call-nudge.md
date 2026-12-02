---
name: Duplicate tool call nudge
source: studio/backend/core/inference/tool_loop_controller.py:1245
kind: system
used: Sent as a hidden user message instead of running a tool call identical to one that already completed in the batch.
---

One earlier request to call tool '{{tool_name}}' in this batch was not executed because an identical call had already completed successfully and nothing has changed since, {{result_note}} {{follow_up}}

## result_note (result still shown)

so its result above still holds. Do not repeat the same tool call.

## result_note (result dropped by the context fit)

but its result was dropped to save space; do not guess it.

## follow_up (final pass)

Provide the final answer now without calling more tools.

## follow_up (otherwise)

Answer from the results you have; call a different tool only if it would return information you do not have yet.
