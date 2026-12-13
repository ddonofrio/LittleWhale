# pull-requests

## What it does

Internal pull requests: changes agents publish for a person to review, each a branch with one commit in a repository and a record in a folder outside the working folder. The [pull-requests](../../tools/pull-requests/README.md) family's tools make and read them; this feature's options say where the records are kept, which repository changes start from and branches are delivered to, the branch changes start from, how branches are named, who authors the commits, and how many pull requests may wait for review at once. States follow git: a person reviews and merges with plain git, and the records keep up.

## How to use it

| Option | Kind | Effect | all four presets |
|---|---|---|---|
| `pullRequestsFolder` | text | The folder records are kept in, one folder per repository. `<home>` is the engine's home, `~` the user's; a relative path is inside the engine's home; empty is the default | `<home>/pull-requests` |
| `upstream` | text | Another repository that changes start from and pull request branches are delivered to: a folder (absolute, `~/…`, or relative to the working folder), or `<source>` for LittleWhale's own source code, the repository that holds this engine. Empty: the working folder's own repository | empty |
| `baseBranch` | text | The branch changes start from. Empty: the upstream's checked-out branch, or without an upstream `main`, `master`, the base of the working folder's last start, then its current branch | empty |
| `branchPrefix` | text | What every pull request branch's name starts with, such as `improve/`; letters, digits, `.`, `_`, `-`, and `/` between parts | empty |
| `authorName` (advanced) | text | Who authors and commits the commits; empty is the default | `LittleWhale` |
| `authorEmail` (advanced) | text | Their email; the default's `.invalid` domain is reserved (RFC 2606), so the address is nobody's | `agent@littlewhale.invalid` |
| `maxOpen` | number, 1 to 1000, or none | How many pull requests of the repository may wait for review at once. With that many open, `pull_request_start` says so (it still prepares the folder) and `pull_request_create` refuses with `TOO_MANY_OPEN` before anything is committed or a branch made, until one is merged or closed. None allows any number | none |

No source project has internal pull requests, so every preset has the same values.

```js
options: { "pull-requests": { upstream: "<source>", baseBranch: "main", branchPrefix: "improve/", maxOpen: 5 } },
```

A record is `<NNNN>-<slug>.md` and `<NNNN>-<slug>.diff` in `<pullRequestsFolder>/<repository folder name>/` (`LittleWhale`, `LittleWhale-2` for a second repository of that name, told apart by its `repository.json`). [api.md](../../docs/api.md#pull-requests) gives the format.

Behaviors: `records-kept` (two files per pull request, numbered from 1 per repository, in a folder of its own), `states-follow-git` (an open pull request whose change is in the base becomes merged; one whose branch is gone, closed), `open-limit` (with `maxOpen` open, the start says no more can be published and the create refuses), `merge-frees-place` (a branch merged or deleted no longer counts, without anyone listing first).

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
| `maxOpen:unlimited` | Three pull requests are published, and the start says `Open pull requests: 3` |
| `maxOpen:typical` | With 3, the start says `0 of at most 3`, then `1 of at most 3`, and the second create publishes |
| `maxOpen:max` | With 1000, the node runs and the start says `1 of at most 1000` |
| `maxOpen:min`, `#open-limit` | With 1 and one open, the start says no more can be published and still prepares the folder; the create refuses, with no branch, no commit, nothing staged, the file still there, and no record |
| `#merge-frees-place` | With 1, after the start said the limit was reached, `main` is fast-forwarded to the open pull request's branch; the create that follows publishes #2 |

## How it works

The feature mounts nothing (`compile` returns `{}`). [`settings.mjs`](settings.mjs) reads its options as plain values (`pullRequestSettings`, `resolvePlace`, `SOURCE_ROOT`): an empty text takes the default, and an upstream that resolves to the working folder itself is no upstream. The family's compile passes the upstream, the base branch, the author, and `maxOpen` to its plugin; the engine ([`index.mjs`](../../index.mjs)) passes the whole settings, with its home, to its host's store ([`host/pull-requests.mjs`](../../host/pull-requests.mjs)) on each bridge request, so the records folder, the repository, the branch prefix, and the limit the host enforces never come from the runtime. `maxOpen` is read as an integer from 1 to 1000, anything else as no limit (`maxOpenOf`). The count is of the repository's records in state `open`, after the tools brought their states up to date from git; the host checks it under the repository's lock when it gives out a number.

## What it took from which project

Nothing: no source project has internal pull requests. How `<home>` and `~` resolve follows the [skills](../skills/README.md) feature's folders.

## Limits

- The upstream is a folder on this machine; a remote, such as GitHub, is not supported yet.
- `<source>` is the folder above `engine/`, whatever repository that is; a copy of LittleWhale without its `.git` is no repository.
- A relative records folder is inside the engine's home, where a relative skills folder is inside the environment: records must stay out of every working folder.
- The family's own limits are in its [README](../../tools/pull-requests/README.md#limits).
