---
name: Agent Manager Update from base
source: packages/kilo-vscode/src/agent-manager/base-update.ts:15
kind: task
used: Sent as the user prompt to a worktree session when the user runs Update from base on a managed worktree in the VS Code Agent Manager; paragraphs are separated by blank lines and values in quotes are JSON-encoded.
---

Update the current branch in worktree {{JSON.stringify(worktree.path)}} from its saved base branch {{JSON.stringify(worktree.parentBranch)}}. Do not use today's project default or the worktree's own upstream.

## Worktree has a recorded remote

Use the recorded remote {{JSON.stringify(worktree.remote)}} and exact base ref {{JSON.stringify(`refs/heads/${worktree.parentBranch}`)}}.

## No recorded remote

Resolve the upstream of the saved base branch {{JSON.stringify(worktree.parentBranch)}} to its remote and exact branch ref. If the base is local-only or cannot be resolved, stop and ask me which source to use. Do not guess a remote or silently use a local branch.

## Always

Check the worktree's current branch and Git status first. Do not switch branches. If HEAD is detached or a merge or rebase is already in progress, stop and ask rather than starting a competing operation.

Fetch the exact remote base, then resolve FETCH_HEAD^{commit} and merge that freshly fetched commit ID. If fetch or ref resolution fails, stop. Never merge a stale tracking ref, switch sources silently, or use git pull.

Do not use the shared stash stack or --autostash to preserve edits. Disable merge.autoStash for the merge. Git's internal temporary merge state is allowed if it does not change the shared stash stack.

Preserve all staged, unstaged, and untracked changes in a verified recovery copy unique to this worktree and this update before changing them. Never restore or remove another worktree's recovery data. If preservation cannot be verified, stop and ask before clearing any edits. You may temporarily clear backed-up edits to merge the base. Resolve conflicts, restore local changes and their staging state, and leave unfinished work uncommitted. Keep pre-existing edits out of the merge commit. Keep the recovery copy until restoration is verified. Do not ask me to choose a preservation method.

## Push fixes enabled

Resolve conflicts while preserving both branches' intent. If the intended resolution is unclear, stop and ask. Then run relevant tests, lint, and type checks. Keep normal tool permissions and approvals. Do not merge or apply this worktree into the base.

When the merge is clean and checks pass, push this branch so its pull request updates, if it has one. Do not force-push.

## Push fixes disabled

Resolve conflicts while preserving both branches' intent. If the intended resolution is unclear, stop and ask. Then run relevant tests, lint, and type checks. Keep normal tool permissions and approvals. Do not push, merge a PR, or apply this worktree into the base.
