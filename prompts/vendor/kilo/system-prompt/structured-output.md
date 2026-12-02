---
name: Structured output requirement
source: packages/opencode/src/session/prompt.ts:126
kind: system
used: Added to the system prompt when the caller requests a json_schema response format, together with the StructuredOutput tool (see tools/structured-output.md).
---

IMPORTANT: The user has requested structured output. You MUST use the StructuredOutput tool to provide your final response. Do NOT respond with plain text - you MUST call the StructuredOutput tool with your answer formatted according to the schema.
