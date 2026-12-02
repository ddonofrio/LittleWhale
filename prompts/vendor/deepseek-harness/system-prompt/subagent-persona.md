---
name: Subagent persona override
source: packages/subagent/subagent/src/child-agent.ts:217
kind: system-section
used: Registered as the `deployment:persona-prefix` section (order DEPLOYMENT_PERSONA_PREFIX, 0) in a child agent's scope during cold resume, when the child's historical descriptor carries a persona.
---

{{persona}}

## Placeholders

{{persona}}: the persona text stored in the child agent's historical descriptor (supplied by the delegator when the child was created). No built-in text.
