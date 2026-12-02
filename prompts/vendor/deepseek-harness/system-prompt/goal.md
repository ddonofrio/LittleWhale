---
name: Goal tools guidance
source: packages/goal/tool-goal/src/index.ts:115, packages/goal/tool-goal/src/index.ts:189
kind: system-section
used: Registered as section `tool:goal` (order TOOL_GOAL, 2400) by the tool-goal plugin whenever the goal tools (get_goal, create_goal, update_goal) are registered.
---

create_goal may infer goal intent from a direct human request in any language. After session resume or fork, an active goal is disarmed: when a human asks to continue or resume in any wording or language, use update_goal action resume to rearm it. Mark complete only when the objective is actually achieved. Mark blocked only after the same blocking condition persists for at least {{blockedAfterConsecutiveRounds}} consecutive goal rounds, and report that concrete condition in blocked_reason; difficulty, uncertainty, or useful remaining work is not blocked.

## Retirement notice

The goal-management tools are no longer available. Their guidance no longer applies.

## Placeholders

{{blockedAfterConsecutiveRounds}}: plugin config `blockedAfterConsecutiveRounds` (default 3).
