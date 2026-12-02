---
name: Goal tool
source: packages/opencode/src/kilocode/session/goal/tool.ts:23
kind: tool
used: Sent as the description of the `goal` tool in the CLI and VS Code clients, letting the model start or resume a multi-turn session Goal.
---

Start or resume a session Goal so you keep working toward one objective across turns. Use action start with an objective, or action resume to continue a saved goal that is paused, blocked, or complete. The goal becomes active and the goal loop continues automatically after this turn. Do not keep working in this turn; give a short final response and report the outcome later with goal_report. Completion is your report, not independent verification. This tool does not grant permission or change scope.

## Parameters

- action: start a new goal with an objective, or resume the saved goal.
- objective: The objective for action start. Ignored for action resume.
