---
name: Worktree promotion handoff note
source: packages/kilo-vscode/src/agent-manager/promotion-handoff.ts:10
kind: task
used: Recorded as a synthetic user message (no reply) when the VS Code Agent Manager moves an existing session into a git worktree.
---

<system-reminder>
This session was moved to a git worktree.
Use this as the current working directory: {{input.directory}}
The worktree branch is: {{input.branch}}
</system-reminder>
