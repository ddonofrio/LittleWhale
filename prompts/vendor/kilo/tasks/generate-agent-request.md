---
name: Agent generation request
source: packages/opencode/src/agent/agent.ts:561
kind: task
used: User message sent with the agent generation system prompt (tasks/generate-agent.md) when the user asks Kilo to create an agent from a description.
---

Create an agent configuration based on this request: "{{input.description}}".

IMPORTANT: The following identifiers already exist and must NOT be used: {{existing.map((i) => i.name).join(", ")}}
  Return ONLY the JSON object, no other text, do not wrap in backticks
