---
name: Agent switch reminder
source: packages/opencode/src/kilocode/session/agent-switch.txt
kind: system
used: Appended (after two newlines) as a synthetic part of the user message when the active agent differs from the agent of the previous message; code fills ${prior}, ${current}, and ${capability}.
---

<system-reminder>
The active agent has changed from ${prior} to ${current}.
This supersedes earlier agent-switch reminders. Your instructions and permissions are those of the ${current} agent as given in the current system prompt; earlier turns reflect the previous agent, not your current capabilities.
${capability}
</system-reminder>

## ${capability} for a native agent that cannot edit (packages/opencode/src/kilocode/session/mode-reminders.ts:25)

This agent cannot modify files or run mutating commands. If a request needs implementation, suggest switching to an agent that can.

## ${capability} for a native agent that can edit

This agent may modify files and run commands within its configured permissions.

## ${capability} for a custom or organization agent

Use the tools according to this agent's configured permissions; the permission system reports what is allowed.
