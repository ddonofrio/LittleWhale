---
name: Plan review outcome
source: packages/plan/plan-mode/src/index.ts:313, packages/plan/plan-mode/src/index.ts:378, packages/plan/plan-mode/src/index.ts:338
kind: context
used: Returned to the model as the `exit_plan_mode` tool result after the user reviews the plan in the "Plan review" question (Approve / Keep planning).
---

## Approved

Plan approved — plan mode exited; carry out the plan starting with your next step.

## Review dismissed by the user

The user dismissed the plan review to reply in their own words; plan mode remains active.

## Keep planning, no feedback (error result)

The user chose to keep planning; revise the plan and present it again.

## Keep planning, with feedback (error result)

The user chose to keep planning; their feedback: {{feedback}}

## Placeholders

{{feedback}}: the custom text the user typed in the review answer.
