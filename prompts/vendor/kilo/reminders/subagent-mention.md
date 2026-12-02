---
name: Subagent mention
source: packages/opencode/src/session/prompt.ts:1351
kind: system
used: Appended as a synthetic text part after an @agent mention in a user message, asking the model to delegate to that subagent through the task tool.
---

 Use the above message and context to generate a prompt and call the task tool with subagent: {{part.name}}{{hint}}

## {{hint}} when the agent's permissions deny that subagent

 . Invoked by user; guaranteed to exist.
