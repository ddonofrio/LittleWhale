# file-history-revert

## What it does

Records what the agents' tools change in the environment's files, turn by turn, in a store the engine keeps in its own home, where no agent can reach it. A client lists each turn's changed files with the lines added and removed, reads their diffs, and reverts the files to before a turn. A revert also branches the conversation: the lead continues in a new session that holds the turns before the target, and the old session stays as it was. A revert is itself recorded and can be undone.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `fileHistory` | select `off` \| `turn-summary` \| `step-snapshots` \| `call-history` | `call-history` | `turn-summary` | `step-snapshots` | `call-history` |
| `historyMaxFileBytes` (advanced) | number 1024 to 67,108,864 | 16 MiB | 2 MiB | 2 MiB | 16 MiB |
| `revert` | toggle | on | off | on | on |

- `call-history`: the folder is looked at before and after each tool call whose tool is not declared `readOnly` (definition/arguments.mjs), so each change is attributed to the call and the agent that made it, with or without git.
- `step-snapshots`: before and after each step of every agent.
- `turn-summary`: at the start and end of each of the lead's turns when the folder is a git checkout; otherwise only around the lead's file tools (tools that declare paths and no command), so a shell command's changes are not seen. Subagents' file-tool changes are not recorded, as in DeepSeek Harness.
- A file larger than `historyMaxFileBytes` is listed as `untracked`: no content, no diff, and a revert cannot put it back.

```js
options: { "file-history-revert": { fileHistory: "call-history", historyMaxFileBytes: 16 * 1024 * 1024, revert: true } }
```

The client's commands ([api.md](../../docs/api.md#file-history)):

```js
const listed = await node.command("file-changes", { session: node.session });
// { session, mode, turns: [{ turn: 1, files: [{ path: "a.txt", status: "modified", added: 1, removed: 1, agents: ["lead"] }] }],
//   external: [{ at, files: [{ path, status }] }], reverts: [{ id, at, files }] }
const diff = await node.command("file-diff", { session: node.session, turn: 1, path: "a.txt" });
// { session, turn, files: [{ path, status, added, removed, agents, diff: "--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n …" }] }
const report = await node.command("file-revert", { session: node.session, turn: 2, dryRun: false, force: false });
// { id: "revert-…", dryRun, session: "<the branch>", previous, restored, recreated, deleted, conflicts, untracked, errors }
await node.command("file-revert", { undo: report.id });
```

A status is `added`, `modified`, `deleted`, or `untracked`. `turns` lists the session's own turns and those it inherited from the session it branched from; `external` lists changes found when no agent was writing, such as a person's edit. A diff is cut at 256 KiB; a binary file has none (`null`).

Behaviors: `turn-record`, `over-size-untracked`, `revert-before-turn`, `user-edit-conflict`, `dry-run`, `revert-undone`, `branch-session`, `busy-refused`, `turn-summary-no-git`, `engine-files-skipped`, `subagent-attributed`, `external-flagged`.

## How it works

| File | Job |
|---|---|
| [`rules.mjs`](rules.mjs) | Which paths history follows (not `.littlewhale/`, where tool-result-limits saves outputs, nor `.git/`); what a snapshot changed (`snapshotChanges`, `settle`); which records a session sees (`lineage`, `recordsOf`); each turn's files (`turnsOf`); the revert plan and its report (`revertTarget`, `lastAfter`, `planRevert`, `reportOf`); where a branch's log ends (`seedBoundary`); the texts the client reads |
| [`diff.mjs`](diff.mjs) | Line counts and unified diffs, on Myers' algorithm |
| [`store.mjs`](store.mjs) | The store, in `<home>/file-history/<16 hex of the folder's SHA-256>/`: `state.json` (each file's key and content id), `blobs/` (contents by SHA-256), `records.jsonl` (one record per line), `branches.json` |
| [`plugin.mjs`](plugin.mjs) | Follows the agents and answers the commands |

**Snapshots.** A snapshot lists the folder's regular files with a key (modification time in nanoseconds, size, inode): git's listing (`ls-files --cached --others --exclude-standard`, so `.gitignore` is honored) in a git checkout, otherwise a walk that skips dot folders, `node_modules`, `__pycache__`, and virtual environments, at most 20,000 files and folders. Every file history already knows, and every path the call names, is looked at too, so a file in a dot folder is followed once a tool names it. A file whose key changed is read and its content kept by SHA-256; the same content read again is no change. The first snapshot of a folder is where its history starts.

**Records.** Each record names the root session and its turn (a subagent's changes go to the turn of the lead that launched it), the session and agent that made the change, the tool and call or the step, and each file's side before and after. A change found before a call, when no other call is being recorded, is `external`; one found while another call runs goes to the call that started first, and both are marked ambiguous (Unsloth Studio).

| Hook | What it does |
|---|---|
| `tools/pre-execute`, prepended | After the other rules allow the call: a snapshot, and the call's recording starts (`call-history`; `turn-summary` without git, limited to the call's paths). In `step-snapshots` and `turn-summary`, the call waits for the step's or turn's snapshot |
| `session/event` | Follows each session's turn; `step/start` and `step/end` (`step-snapshots`); the lead's `turn/start` and `turn/end` in a git checkout (`turn-summary`); `tool/result`, logged once every post-execute listener (a formatter's included) is done, ends a call's recording with a snapshot recorded as the call's |

**Revert.** `file-revert` is refused while any agent works, a call or step is being recorded, or another revert runs. It records first what changed since the last snapshot, then plans each file the target turns (or the undone revert) changed, as Unsloth Studio's rewind does: back to its side before the first of those changes; a file already so is left; a file whose content is not what the session's last record of it says (a person changed it, or another session) or that an ambiguous call wrote is a conflict, left alone unless `force`; an untracked file is reported as such. A file is written whole (a temporary file renamed over it) and never through a link out of the folder. The revert is recorded with its id, which `{ undo }` names.

**The branch.** Unless it is a dry run or an undo, the revert then reads the lead's log from DeepSeek Harness's session store, cuts it at the last `turn/end` before the target turn, and creates a new session seeded with it (`buildForkSeed`, `agents.create` with the lead's model), which it releases at once. It asks the host to move the lead there (`littlewhale.hostRequest("lead-session", { session, previous })`): the host resumes the new session, later sends go to it, and the node emits a `lead-session` event. The store remembers the branch, so the new session lists the turns it inherited, and reverting it again reaches them.

## What it took from which project

- Unsloth Studio (AGPL-3.0, commit `2453070`), `studio/backend/core/inference/file_history.py`: the known state and its sync, blobs by content, external and ambiguous checkpoints, the rewind plan, its conflict rule and report, writing a file back whole, the 16 MiB file limit and 256 MiB per sync; `tools.py`: the walk's skipped folders and its 20,000 caps.
- Kilo Code (MIT, commit `7c44bcc`): snapshots at each step's start and finish (`src/snapshot/`), `.gitignore` honored, the 2 MiB limit, refusing a revert while busy, line counts per file and the 256 KiB cap on a served diff (`src/session/revert.ts`, `src/session/summary.ts`).
- DeepSeek Harness (MIT): per-turn snapshots with git and file-tool captures without it, subagents left out, the 2 MiB limit and the 30-second git time-out (`packages/workspace/`); the fork seed of its session store.

## Limits

- Kilo Code hides the reverted messages and deletes them at the next prompt; here the conversation always branches into a new session (DeepSeek Harness's logs are append-only), so there is no option for it.
- Two nodes open on one folder at once keep one store without a lock; their records may interleave wrongly.
- Records are never removed: the store grows with the folder's history (Unsloth Studio keeps at most 500 checkpoints per chat and 2 GiB in all).
- A revert puts back files only: processes, installed packages, and files outside the folder stay as they are. Undoing a revert puts the files back but does not move the lead back to the old session; the client can open it (`engine.open({ session: previous })`).
- `turn-summary` in a git checkout sees changes made during a turn by anything, not only the agents.
- A file the walk never reaches (past its caps, or inside a dot folder no tool named) is not followed.
- A call made by a program (`run_code`) is recorded as part of the `run_code` call.
