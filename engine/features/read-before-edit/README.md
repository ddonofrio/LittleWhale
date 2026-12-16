# read-before-edit

## What it does

An agent may create a file without reading it, but may overwrite, edit, or delete a file only after its session has read it, and only while the file is as it was read. A file changed since the read, by a shell command or anything else, must be read again first. A file the session read that is no longer there, removed by a shell command or anything else, has nothing left to lose: a `write`, which gives the whole content, creates it again, and an `edit` of it is refused with the words that it is gone and that `write` creates it.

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

And in LittleWhale's words, for an `edit` of a file the session read that is no longer there, where DeepSeek Harness's provider would say the file changed since it was read and ask for a read that cannot be done: `cannot edit "notes.txt": the file no longer exists — write creates it with its whole content`. A `write` of such a file answers as any creation does, `Created file`.

Behaviors: `overwrite-needs-read`, `changed-since-read`, `create-without-read`, `write-after-delete`, `edit-after-delete`, `resume-forgets`.

## How it works

DeepSeek Harness's file tools (`write`, `edit`, `apply_patch`, from `tool-fs`) ask the `fs/write-intent`, `fs/edit-intent`, and `fs/delete-intent` waterfalls what guard a change carries, and report on `fs/observed` each file they read or changed, with its version. [`rule.mjs`](rule.mjs) keeps what each session has seen and turns it into the guard: a write of an unread file may only create it, a write or edit of a read file applies only at the version read, and the provider checks the guard atomically. [`plugin.mjs`](plugin.mjs) runs at the root: it records every observation and answers the three waterfalls for an agent whose option is on; for an agent whose option is off it lets them fall through to the unconditional default. Observations are kept by the session object, in memory, so a continued session starts with none.

Before it answers a `write` or an `edit` of a file the session read, the plugin asks the node's file service (`fs`, the one the tools use) what is at the path now, with one `stat`. Where nothing is, the write's guard becomes create-if-absent (`writeIntentNow`), so the tool itself writes the file as a creation: its sandbox check, its atomic no-replace publish (a file that appears in the meantime is not overwritten), its result, and its report on `fs/observed` are those of any creation, and the session's record of the file is its new version, so a later edit works. A file there, changed or not, or a directory, keeps the guard, and the provider refuses as before. Where nothing is, an `edit` call is refused with code `FS_NOT_FOUND` and `goneText` (`editIntentNow`), which the tool passes on as it is; `apply_patch`, which asks the same slot, keeps the provider's reason, since an agent with it may have no `write`. A look that fails, or a node with no file service, leaves the guard as it was.

## What it took from which project

DeepSeek Harness (MIT): the rule, its states (unseen, seen missing, seen at a version), and its texts, ported from `packages/fs/fs-observation-policy/src/index.ts`. The plugin takes the place of that package's plugin, which answers the waterfalls for every agent of a node alike and so cannot differ per agent. Kilo Code and Unsloth Studio enforce nothing.

## Limits

- Only DeepSeek Harness's file tools report reads: a file read with a shell command (`cat`) does not count as read.
- Any read authorizes a change, even of a few lines of the file.
- Reads are forgotten when a session is continued.
- With the option off, an `edit` of a file that is not there keeps the provider's reason, `file changed since it was read — re-read the file, then retry`; so does an `apply_patch` update of one.
