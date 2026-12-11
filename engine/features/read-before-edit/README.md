# read-before-edit

## What it does

An agent may create a file without reading it, but may overwrite, edit, or delete a file only after its session has read it, and only while the file is as it was read. A file changed since the read, by a shell command or anything else, must be read again first.

## How to use it

One option, `requireReadBeforeEdit` (toggle, per agent):

| Preset | Value | What happens |
|---|---|---|
| `littlewhale` | on | The rule holds: it keeps a small model from overwriting a file it never looked at |
| `deepseek` | off | Writes and edits are unconditional, as DeepSeek Harness's base composition leaves its policy plugin off |
| `kilo` | off | Kilo Code's edit tool asks for a read in its description; nothing enforces it |
| `unsloth` | off | Unsloth Studio has no such rule |

```js
options: { "read-before-edit": { requireReadBeforeEdit: true } },
agentOptions: { scout: { "read-before-edit": { requireReadBeforeEdit: false } } },
```

What the model reads, in DeepSeek Harness's words (its file tools word them):

- a change of a file the session has not read: `cannot modify "notes.txt": file has not been read — read the file, then retry`;
- a change of a file changed since the read: the provider's reason, then ` — re-read the file, then retry`;
- an edit of a file the session saw missing: `cannot edit "notes.txt": not found`.

Behaviors: `overwrite-needs-read`, `changed-since-read`, `create-without-read`, `resume-forgets`.

## How it works

DeepSeek Harness's file tools (`write`, `edit`, `apply_patch`, from `tool-fs`) ask the `fs/write-intent`, `fs/edit-intent`, and `fs/delete-intent` waterfalls what guard a change carries, and report on `fs/observed` each file they read or changed, with its version. [`rule.mjs`](rule.mjs) keeps what each session has seen and turns it into the guard: a write of an unread file may only create it, a write or edit of a read file applies only at the version read, and the provider checks the guard atomically. [`plugin.mjs`](plugin.mjs) runs at the root: it records every observation and answers the three waterfalls for an agent whose option is on; for an agent whose option is off it lets them fall through to the unconditional default. Observations are kept by the session object, in memory, so a continued session starts with none.

## What it took from which project

DeepSeek Harness (MIT): the rule, its states (unseen, seen missing, seen at a version), and its texts, ported from `packages/fs/fs-observation-policy/src/index.ts`. The plugin takes the place of that package's plugin, which answers the waterfalls for every agent of a node alike and so cannot differ per agent. Kilo Code and Unsloth Studio enforce nothing.

## Limits

- Only DeepSeek Harness's file tools report reads: a file read with a shell command (`cat`) does not count as read.
- Any read authorizes a change, even of a few lines of the file.
- Reads are forgotten when a session is continued.
