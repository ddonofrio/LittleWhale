# project-instructions

## What it does

Tells each agent the environment's instruction files (`AGENTS.md` and its kin) and the harness's global instructions, in its preset's wording:

- **DeepSeek Harness's wording:** a `<system-reminder>` message before the first request, then a message of changes when a file is added, changed, or removed between steps.
- **Kilo Code's, Unsloth Studio's, and LittleWhale's:** a system-prompt section, which DeepSeek Harness sends again when its text changes.
- **Nested instructions.** Instruction files in the subfolders of a file the agent works on: with the result of reading it (Kilo Code), or in a message before the next request (DeepSeek Harness).

Only files inside the environment folder are read: a link leading out of it, a file over 1 MiB, or anything but a regular file is skipped. Instruction files in a user's home folder are not read; the global instructions take their place.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `instructionFiles` | list of names, up to 16 | `AGENTS.md`, `CLAUDE.md` | `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md`, `CLAUDE.local.md` | `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md` | `AGENTS.md`, `CLAUDE.md` |
| `instructionChain` (advanced) | select `first-match` \| `first-non-empty` \| `all-files` | `first-match` | `all-files` | `first-match` | `first-non-empty` |
| `instructionsMaxBytes` (advanced) | number 1024–1048576, or no limit | 8192 | 65536 | no limit | 32768 |
| `nestedInstructions` | select `attach-to-read` \| `next-request` \| `off` | `attach-to-read` | `next-request` | `attach-to-read` | `off` |
| `globalInstructions` | text, up to 65536 | empty | empty | empty | empty |

```js
options: { "project-instructions": { instructionFiles: ["AGENTS.md", "CLAUDE.md"], instructionChain: "first-match", instructionsMaxBytes: 8192, nestedInstructions: "attach-to-read", globalInstructions: "" } }
```

`instructionChain` picks the files of one folder: the first listed name it holds, the first that is not blank, or every one (a file whose trimmed text repeats an earlier one left out).

The wording, from [`rules.mjs`](rules.mjs), by the agent's `promptStyle`:

| Style | Text | Size limit |
|---|---|---|
| `littlewhale` | `Follow these project instructions.`, then `From AGENTS.md:` and the text for each file | on the files together; a cut file ends `[AGENTS.md was cut short.]`, left-out files are named |
| `deepseek` | `<system-reminder>`, DeepSeek Harness's intro, `Instructions from: AGENTS.md` and the text for each file | on the whole message; the broadest files go first, then the last is cut, with `Workspace instruction budget … bytes: omitted …; truncated … from A to B bytes` |
| `kilo` | `Instructions from: <absolute path>` and the text for each file | on the files together |
| `unsloth` | `<agents_md>`, then `# Source: AGENTS.md` and the text for each file | per file, with `[AGENTS.md truncated at 32 KiB]` |

The global instructions come first, named `global instructions`.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted in each agent's preset. For a section style it registers the `instructions` section, whose text is read from the files at each assembly. For DeepSeek Harness's style it enters messages in `agent/pre-step`; each message's `source.state` records what the session was told (each file and the digest of its text), and the next step reads that state back from the session log, so a resumed session carries on. Nested files are found in `tools/post-execute` after a `read`, `write`, or `edit`: appended to a read result where `nudges.noticePlacement` says, once per file per session, or kept for the next step's message.

## What it took from which project

- **DeepSeek Harness:** the default names, every file per folder, the texts of the baseline, additions, updates, and removals, and the budget with its marker (`packages/context/agent-instructions`, simplified to one chain).
- **Kilo Code** (MIT, commit 7c44bcc): the names, the first match, `Instructions from:`, and nested instructions with the read result (`session/instruction.ts`).
- **Unsloth Studio** (AGPL-3.0, commit 2453070): the first non-empty file, `<agents_md>`, `# Source:`, and the cap note (`core/agents_md.py`).

## Limits

- The agent's working directory is the environment folder, so the "upward" chains of the projects reduce to the folder's own files; subfolders come through nested instructions.
- Section styles tell only additions for nested files, not changes or removals; files attached to read results are remembered in memory, so after a restart one may be attached again.
- DeepSeek Harness's separate budgets for user-global and project files are one budget here.
