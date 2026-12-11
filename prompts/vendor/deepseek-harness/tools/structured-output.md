---
name: structured_output tool
source: packages/subagent/subagent/src/structured.ts:78
kind: tool
used: Sent as the description of the `structured_output` tool, registered in a child agent's scope when its delegator requested a structured result; its parameters are the requested JSON Schema.
---

Report your final structured result. Call this exactly once, when your answer is complete; the arguments must match this tool's parameter schema exactly.
