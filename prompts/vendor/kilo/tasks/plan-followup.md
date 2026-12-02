---
name: Plan follow-up messages
source: packages/opencode/src/kilocode/plan-followup.ts:426
kind: task
used: Injected as the user message after plan_exit, depending on whether the user starts a new implementation session, continues in the same session, or keeps refining.
---

## Start new session

The first user message of the new code-agent session. Sections are joined by blank lines; the handover section is filled in once the plan handover summary returns, and the todo section appears only when the planning session had todos (one `- [x]`, `[~]`, `[-]`, or `[ ]` line per todo).

Plan file: {{file}}
Read this file first and treat it as the source of truth for implementation.

## Handover from Planning Session

{{handover}}

## Todo List

{{todoList}}

## Continue here

Implement the plan above.

## Keep refining

Continue refining the plan. Do not implement yet.

## Custom answer

The user's own answer text is injected verbatim as a plan-agent message.
