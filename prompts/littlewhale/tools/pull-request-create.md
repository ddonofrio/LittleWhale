---
name: pull_request_create tool
source: tools/littlewhale/other/pull-request-create.json
kind: tool
used: Sent as the description of the `pull_request_create` tool, of the pull-requests family (engine/tools/pull-requests).
---

Publishes the changes in the working folder as a pull request: it commits every changed, added, and deleted file to a new branch and records the pull request for review. You do not run `git add`, `git commit`, or `git checkout`: this tool does all of it, and names the branch. Call it once, when the change is complete and its tests pass.

- `title` says what the change does in one line, as an order: "Reject an empty workflow name". It is also the commit's first line.
- `body` is what a reviewer reads: the problem, what changed, and how it was tested.
- Files that git ignores, and the `.littlewhale` folder, are never published.

The result gives the pull request's number and branch. Afterwards the working folder is on the new branch, with nothing left to commit.

## Parameters

- title (required): One line that says what the change does, as an order, such as "Reject an empty workflow name".
- body (required): What a reviewer reads: the problem, what changed, and how it was tested.
