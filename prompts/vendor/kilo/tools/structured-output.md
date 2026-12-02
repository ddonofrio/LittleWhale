---
name: StructuredOutput tool
source: packages/opencode/src/session/prompt.ts:118
kind: tool
used: Sent as the description of the `StructuredOutput` tool when the user requests a JSON-schema response format; its input schema is the user-supplied schema.
---

Use this tool to return your final response in the requested structured format.

IMPORTANT:
- You MUST call this tool exactly once at the end of your response
- The input must be valid JSON matching the required schema
- Complete all necessary research and tool calls BEFORE calling this tool
- This tool provides your final answer - no further actions are taken after calling it

## Parameters

The parameters are the JSON schema supplied with the user's structured-output request (with `$schema` removed); Kilo defines none of its own.
