---
name: Tool timeout result
source: packages/guard/timeout-policy/src/index.ts:41
kind: context
used: Returned to the model as the error tool result when a tool that declares `timeoutMs` exceeds its budget under the timeout policy.
---

Error: tool call timed out after {{timeoutMs}}ms

## Placeholders

{{timeoutMs}}: the tool's declared time budget in milliseconds.
