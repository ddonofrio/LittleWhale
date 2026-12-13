# pull-requests

## What it does

Internal pull requests: changes agents publish for a person to review, each a branch with one commit in a repository and a record in a folder outside the working folder. The [pull-requests](../../tools/pull-requests/README.md) family's tools make and read them; this feature's options say where the records are kept, which repository changes start from and branches are delivered to, the branch changes start from, how branches are named, and who authors the commits. States follow git: a person reviews and merges with plain git, and the records keep up.

## How to use it

| Option | Kind | Effect | all four presets |
|---|---|---|---|
| `pullRequestsFolder` | text | The folder records are kept in, one folder per repository. `<home>` is the engine's home, `~` the user's; a relative path is inside the engine's home; empty is the default | `<home>/pull-requests` |
| `upstream` | text | Another repository that changes start from and pull request branches are delivered to: a folder (absolute, `~/…`, or relative to the working folder), or `<source>` for LittleWhale's own source code, the repository that holds this engine. Empty: the working folder's own repository | empty |
| `baseBranch` | text | The branch changes start from. Empty: the upstream's checked-out branch, or without an upstream `main`, `master`, the base of the working folder's last start, then its current branch | empty |
| `branchPrefix` | text | What every pull request branch's name starts with, such as `improve/`; letters, digits, `.`, `_`, `-`, and `/` between parts | empty |
| `authorName` (advanced) | text | Who authors and commits the commits; empty is the default | `LittleWhale` |
| `authorEmail` (advanced) | text | Their email; the default's `.invalid` domain is reserved (RFC 2606), so the address is nobody's | `agent@littlewhale.invalid` |

No source project has internal pull requests, so every preset has the same values.

```js
options: { "pull-requests": { upstream: "<source>", baseBranch: "main", branchPrefix: "improve/" } },
```

A record is `<NNNN>-<slug>.md` and `<NNNN>-<slug>.diff` in `<pullRequestsFolder>/<repository folder name>/` (`LittleWhale`, `LittleWhale-2` for a second repository of that name, told apart by its `repository.json`). [api.md](../../docs/api.md#pull-requests) gives the format.

Behaviors: `records-kept` (two files per pull request, numbered from 1 per repository, in a folder of its own), `states-follow-git` (an open pull request whose change is in the base becomes merged; one whose branch is gone, closed).

| Class | Test |
|---|---|
| `pullRequestsFolder:empty` | The record is under `<home>/pull-requests/env` |
| `pullRequestsFolder:set` | The record is in the folder named, and nothing under the home |
| `upstream:empty` | The branch is in the working folder's own repository |
| `upstream:set` | The branch is delivered to the upstream (the family's `tool.pull_request_create:upstream` test) |
| `baseBranch:empty` | The change starts from `main` |
| `baseBranch:set` | The change starts from `release`, the branch named |
| `branchPrefix:empty` | The branch is `1-add-a-greeting` |
| `branchPrefix:set` | The branches are `improve/1-…` and `improve/2-…` (the family's `numbering` test) |
| `authorName:empty`, `authorEmail:empty` | The commit is LittleWhale's |
| `authorName:set`, `authorEmail:set` | The commit's author and committer are the ones named |

## How it works

The feature mounts nothing (`compile` returns `{}`). [`settings.mjs`](settings.mjs) reads its options as plain values (`pullRequestSettings`, `resolvePlace`, `SOURCE_ROOT`): an empty text takes the default, and an upstream that resolves to the working folder itself is no upstream. The family's compile passes the upstream, the base branch, and the author to its plugin; the engine ([`index.mjs`](../../index.mjs)) passes the whole settings, with its home, to its host's store ([`host/pull-requests.mjs`](../../host/pull-requests.mjs)) on each bridge request, so the records folder, the repository, and the branch prefix never come from the runtime.

## What it took from which project

Nothing: no source project has internal pull requests. How `<home>` and `~` resolve follows the [skills](../skills/README.md) feature's folders.

## Limits

- The upstream is a folder on this machine; a remote, such as GitHub, is not supported yet.
- `<source>` is the folder above `engine/`, whatever repository that is; a copy of LittleWhale without its `.git` is no repository.
- A relative records folder is inside the engine's home, where a relative skills folder is inside the environment: records must stay out of every working folder.
- The family's own limits are in its [README](../../tools/pull-requests/README.md#limits).
