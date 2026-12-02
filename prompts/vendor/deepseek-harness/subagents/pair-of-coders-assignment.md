---
name: Coding-pair assignment
source: packages/subagent/tool-subagent/src/pair-of-coders.ts:61, packages/subagent/tool-subagent/src/pair-of-coders.ts:189
kind: agent
used: Sent to the coding-pair partner `coder` (after the "Agent <name> sent a message:" prefix) as its initial task or as a queued follow-up when the lead calls the coding-pair `subagent` tool.
---

Assignment:
{{assignment}}

Lead scope:
{{leadScope}}

Coordination directory:
{{directory}}

## Placeholders

{{assignment}}: the lead's `prompt` argument.
{{leadScope}}: the lead's `lead_scope` argument.
{{directory}}: `.agents/pair/session-{{encodeURIComponent(root.id)}}`, the session-local coordination directory.
