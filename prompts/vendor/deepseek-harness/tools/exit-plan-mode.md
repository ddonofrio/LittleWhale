---
name: exit_plan_mode tool
source: packages/plan/plan-mode/src/index.ts:83, packages/plan/plan-mode/src/index.ts:297
kind: tool
used: Registered by the plan-mode plugin so the model can present its plan for user review and leave plan mode.
---

Use only in plan mode. Present your plan for the user's review and, on approval, leave plan mode. The user may approve (carry out the plan from your next step) or keep planning — their feedback comes back in the tool result; revise and present again.

## Parameters

- plan: The complete plan, as markdown, starting with a # heading that names it.
