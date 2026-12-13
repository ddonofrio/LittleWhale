# Pull requests

Agents that change code can publish each change as an internal pull request for you to review: a branch with one commit in a git repository, and a record of it in a folder. Nothing leaves your machine, and you review and merge with plain git. Any agent given the pull request tools can work this way. (The teams of a [Kanban board](boards.md) do not use them: a board makes its own branches and merges them itself.)

## What agents do

Four tools, in the **other** category of the [tool library](libraries.md), make and read pull requests. Each needs `git`; on a machine without it they are left out, and the run's journal says so.

| Tool | What the agent does with it |
|---|---|
| `pull_request_start` | Before a new change: puts the working folder on the latest commit of the branch changes start from. Anything not committed is kept in a git stash, which the result names; no branch is moved or deleted |
| `pull_request_list` | Lists the open pull requests (or the merged, the closed, or all), so the agent does not redo one that is waiting for you |
| `pull_request_read` | Reads one pull request: its description, its files, and its diff |
| `pull_request_create` | When the change is done and tested: commits every change to a new branch and records the pull request, with the title and description the agent wrote |

The agent never chooses a branch's name or runs `git commit` itself: the branch is the pull request's number and its title, such as `12-reject-an-empty-workflow-name`, after the **Branch prefix** if you set one. Files the repository's own ignore rules (`.gitignore`, `.git/info/exclude`) leave out and LittleWhale's `.littlewhale` folder are never published; your personal global ignore file is not read, so list such files in the repository's `.gitignore`. Pull requests of one repository are made one at a time, numbered from 1. A change starts from the branch `pull_request_start` chose, even if you check out another branch in the repository before the agent publishes it.

## Where they are

**The branch** is in the repository the pull request belongs to: the harness's **Upstream repository** when you set one, otherwise the working folder's own repository (the run's [environment](runs.md) must be a git repository). With an upstream, agents work in their own folder, start each change from the upstream's branch, and the finished branch is copied into the upstream, beside your own branches. Your checked-out branch, your other branches, and your uncommitted files there are not touched.

**The record** is in the **Pull requests folder**, `~/.littlewhale/pull-requests` by default, in a folder named after the repository (`LittleWhale`; a second repository of the same name gets `LittleWhale-2`). Each pull request is two files:

| File | Holds |
|---|---|
| `0012-reject-an-empty-workflow-name.md` | Its number, title, state, branch, base branch and commits, author, dates, and files, then the description and the list of files with the lines each adds and removes |
| `0012-reject-an-empty-workflow-name.diff` | The commit's diff, cut at 2 MiB |

Records are outside every working folder, so agents read them only through the tools. A record is never overwritten, and a number is never used twice (with one LittleWhale running on the folder at a time).

## Reviewing and merging

Use git in the repository, as you would with a colleague's branch:

```sh
git log --oneline main..12-reject-an-empty-workflow-name    # the one commit
git diff main...12-reject-an-empty-workflow-name            # what it changes
git merge --no-ff 12-reject-an-empty-workflow-name          # accept it (see below for a squash or a cherry-pick)
git branch -D 12-reject-an-empty-workflow-name              # reject it
```

The commits are authored by **LittleWhale** at `agent@littlewhale.invalid` unless you set another **Commit author**; agents' commits skip hooks and signing.

## How many may wait for you

A workflow that publishes without end can leave more pull requests than you can review. Set **Open pull requests at most** to say how many may be open at once. Agents then see the count against it each time they start a change (`Open pull requests: 2 of at most 3`). With that many open, `pull_request_start` tells the agent that no more can be published and not to start a change, and `pull_request_create` publishes nothing: no commit and no branch are made, no record is written, and the change stays in the working folder. Publishing works again as soon as you merge or delete a branch: the tools check git themselves before they count, so you do not need to wait for a list.

## How states follow

A pull request is **open**, **merged**, or **closed**, and the record keeps up with git: whenever agents list, read, or start pull requests, or create one under a limit, an open one whose change is in the base branch (merged, squashed, or cherry-picked) becomes **merged**, and one whose branch is gone without being merged becomes **closed**. The record's file changes then, not before: a record may still say open for a branch you merged since the last list.

A squash or a cherry-pick is found by comparing the change with git's `cherry`, which also compares the lines around it: if the base branch changed lines near the pull request's before you squashed it, the pull request still reads open, and closed once you delete its branch. Merge with `--no-ff`, or keep the branch until the list says merged.

## The options

In the [harness](harnesses.md#integrations), the **Pull requests** feature of the **Integrations** group has the same values in every preset:

| Option | What it does | Default |
|---|---|---|
| **Pull requests folder** | Where records are kept. `<home>` is LittleWhale's home folder, `~` yours | `<home>/pull-requests` |
| **Upstream repository** | A repository on this machine that changes start from and branches are delivered to: a folder, or `<source>` for LittleWhale's own code. Empty: the working folder's own | empty |
| **Base branch** | The branch changes start from and are meant to merge into. Empty: the branch the upstream has checked out, or `main` (else `master`, else the branch the working folder is on) without one | empty |
| **Branch prefix** | What every branch's name starts with, such as `improve/` | empty |
| **Commit author**, **Commit author's email** (advanced) | Who the commits are by | LittleWhale, `agent@littlewhale.invalid` |
| **Open pull requests at most** | How many pull requests of the repository may wait for your review at once, from 1 to 1000. No limit allows any number | No limit |

When the agents run under the **OS sandbox** with **What commands may read** set to **Environment and system**, they cannot read an upstream outside the run's environment: set it to **Everything**. With **.git read-only** on, the tools that write the repository fail.

The [option reference](../engine/docs/options.md) lists the options and the [tool reference](../engine/docs/tools.md) the tools. Publishing pull requests to GitHub is not available yet.
