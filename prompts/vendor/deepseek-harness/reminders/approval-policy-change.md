---
name: Approval policy change notice
source: packages/interaction/user-approval/src/index.ts:219, packages/interaction/user-approval/src/index.ts:79
kind: context
used: Injected into the agent's next step when the user switches the session's approval policy.
---

The user changed the approval policy from "{{previous}}" to "{{policy}}".

## Placeholders

{{previous}}, {{policy}}: `ask the user for approval` (policy `ask`) or `never ask the user for approval` (policy `never`).
