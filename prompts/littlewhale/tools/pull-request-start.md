---
name: pull_request_start tool
source: tools/littlewhale/other/pull-request-start.json
kind: tool
used: Sent as the description of the `pull_request_start` tool, of the pull-requests family (engine/tools/pull-requests).
---

Prepares the working folder for a new change: puts it on the latest commit of the branch changes start from, with no local changes. Call it once, before you start a new change, so that the change is made on the current code and its pull request holds nothing else.

- Changes that were not committed are not lost: they go into a git stash, and the result says so.
- Branches are not moved or deleted. The working folder ends on no branch (a detached HEAD); `pull_request_create` makes the branch later.
- The result says which commit the folder is on and how many pull requests are open.

The working folder must be a git repository.
