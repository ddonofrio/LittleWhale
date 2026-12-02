---
name: Goal wrap-up instruction
source: packages/goal/tool-goal/src/wrapup.ts:17, packages/goal/tool-goal/src/index.ts:304
kind: context
used: Deferred as context after `update_goal` marks the goal complete or blocked during an autonomous goal round, so the model writes one closing message before the run ends.
---

## Goal complete

<goal_complete>
Objective: {{JSON.stringify(objective)}}
The goal is marked complete and this autonomous run is ending. Write the closing message to the user now: state the outcome, summarize what was done and how it was verified, and point to the concrete results (files, commits, or other artifacts). Report only what earlier rounds and tool results in this session actually establish; when a detail is not in the session, say so instead of inventing it. Note anything the user should review or do next. Address the user directly. Do not call any more tools in this run; further work waits for the user's next instruction.
</goal_complete>

## Goal blocked

<goal_blocked>
Objective: {{JSON.stringify(objective)}}
Blocked: {{JSON.stringify(blockedReason)}}
The goal is marked blocked and this autonomous run is ending. Write the closing message to the user now: state what has been completed so far, describe the concrete blocking condition and what you tried, and say exactly what you need from the user to continue. Report only what earlier rounds and tool results in this session actually establish; when a detail is not in the session, say so instead of inventing it. Address the user directly. Do not call any more tools in this run; further work waits for the user's next instruction.
</goal_blocked>
