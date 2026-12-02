---
name: Repeated tool call reminder
source: packages/guard/repeat-tool-reminder/src/index.ts:70, packages/guard/repeat-tool-reminder/src/index.ts:77, packages/guard/repeat-tool-reminder/src/index.ts:208
kind: context
used: Attached as an additional context message to a tool result when the agent makes the same tool call with identical arguments a configured number of consecutive times (the gentle text at the first threshold, the detailed text at later thresholds).
---

## First threshold

You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.

## Later thresholds

Repeated tool call detected:
- tool: {{toolName}}
- consecutive_calls: {{count}}
- arguments: {{canonicalArguments}}
The repeated calls are not making progress. Do not call this tool with these exact arguments again. Inspect the latest result and choose a different action, different arguments, or finish the task if enough evidence has been gathered.

## Placeholders

{{toolName}}: the repeated tool's name.
{{count}}: the number of consecutive identical calls.
{{canonicalArguments}}: the key-sorted JSON arguments, cut to `argumentsPreviewChars` (default 500) with a `… (+N more chars)` suffix when longer.
