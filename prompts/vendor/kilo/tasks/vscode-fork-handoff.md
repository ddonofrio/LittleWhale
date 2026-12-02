---
name: Session fork handoff note
source: packages/kilo-vscode/src/agent-manager/fork-handoff.ts:9
kind: task
used: Recorded as a synthetic user message (no reply) in a forked session when the user forks a session from the VS Code Agent Manager; JetBrains sends the same text with the directory line always present (packages/kilo-jetbrains/backend/src/main/kotlin/ai/kilocode/backend/app/ForkHandoff.kt:25).
---

## With a directory

<system-reminder>
This session was forked from an existing session in the current repository or worktree.
Use this as the current working directory: {{input.directory}}
For this fork, this location supersedes any earlier repository or worktree location retained in the copied context.
The prior conversation context was retained intentionally.
The user may continue the same task, explore an alternative approach, or provide new instructions.
Follow the user's next instruction as the direction for this fork, using retained context when relevant.
</system-reminder>

## Without a directory

<system-reminder>
This session was forked from an existing session in the current repository or worktree.
The prior conversation context was retained intentionally.
The user may continue the same task, explore an alternative approach, or provide new instructions.
Follow the user's next instruction as the direction for this fork, using retained context when relevant.
</system-reminder>
