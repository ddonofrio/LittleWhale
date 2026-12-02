---
name: enter_worktree
source: packages/experimental/tool-worktree/src/index.ts:45
kind: tool
used: Offered to the model when the tool-worktree plugin is loaded, to move the session into a Git worktree.
---

Change this session's working directory to a Git worktree of the checkout it is in. An existing worktree named name is entered as it is. Otherwise a new branch and worktree are created from a local commit, branch, or tag, and uncommitted files stay in the source checkout. exit_worktree returns to the source checkout.

## Parameters

- name: Worktree to enter, also the branch name and checkout directory of a new one: a few lowercase words joined by hyphens that describe the task, such as fix-login-retry. Omit to create a worktree with a generated name.
- from: Local commit, branch, or tag a new worktree starts from. Defaults to HEAD; no fetch is performed. Fails when the worktree already exists.
