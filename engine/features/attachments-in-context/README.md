# attachments-in-context

## What it does

Decides how files given with a message (`node.send({ files: [{ name, text }] })`, [api.md](../../docs/api.md)) and long pasted text enter an agent's context. The host sends each file as one text block, `<attachment name=NAME>` … `</attachment>`; this feature saves it in the environment's `attachments/` folder and gives it inline, inline after a note naming its path (`[NAME: its text is below, so answer from it. The read tool has the file at path = "attachments/NAME"]`), or as that note alone (`[NAME is saved at attachments/NAME in your folder; open it with the read tool, where path = "attachments/NAME"]`). A text block of the user's longer than `pastedTextAsFileOverChars` is saved the same way and given as `<pasted_text name=FIRST LINE.txt bytes=N>`. With `cutOversizedAttachments`, when the prompt is over the budget, older messages' attachments shrink to the note naming their path, and the newest message's attachment is cut to the whole lines that fit with a note that only its first K of T lines are above and where the rest is. Messages are rewritten before they are logged, so every later request repeats them byte for byte.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `attachmentDelivery` | select, per agent | `inline`, `pathNote`, `inlineWithPathNote` | inlineWithPathNote | pathNote | inline | inlineWithPathNote |
| `pastedTextAsFileOverChars` | number | 500 to 1,000,000, or no limit | 4000 | no limit | no limit | 4000 |
| `cutOversizedAttachments` | toggle, per agent | on, off | on | off | off | on |

Cutting reads the budget from `token-budget`; without it nothing is cut. Turning a document into text is the client's job.

Behaviors: `inline-with-note`, `paste-as-file`, `newest-cut`, `older-path-only`, `cut-stable`, `path-note-only`, `wrapper-without-feature`.

## How it works

[plugin.mjs](plugin.mjs), at the root, hooks `agent/pre-step` (prepended): the user messages about to enter are rendered ([rules.mjs](rules.mjs) `render`) and, when cutting, fitted (`cutAttachment`, `keepChars`: a binary search within 64 characters for the message alone, with the system prompt, under the budget less 12.5%). They take the claimed messages' place in the step's list, so the features after it see them too. An older message is cut through compaction-strategy's `rewriteNodes` (a `compaction/prune`, then the replacing `user/message`). Each saved file is recorded as `plugin:littlewhale/attachments-in-context` `{ kind: "saved", name, path, bytes, pasted }` and folded into a session projection; each cut as `{ kind: "cut" }`. It provides `littlewhaleAttachments`: `names(session)`, newest first, which the tool-guidance feature's grounding nudge names, and `files(session)`. The host's side is [host/attachments.mjs](../../host/attachments.mjs).

## What it took from which project

Ported from Unsloth Studio (AGPL-3.0, commit 2453070): the wrappers and the paste's name from the frontend's `pasted-text.ts` (`attachmentContentText`, `pastedTextFileName`, the 4000-character default), the path notes from its sandbox attachments, and the cut from `context_window.py` (`_cut_attachment_bodies`, `fit_oversized_attachments`, its texts, margin, and bounds). The notes name LittleWhale's `read` tool and the agent's folder where Unsloth Studio names its python tool.

## Limits

- Older messages' attachments shrink to their path as soon as the prompt is over the budget, oldest first, where Unsloth Studio cuts only an attachment that alone does not fit.
- A file of the same name with other text is saved as `NAME (2)`, and so on.
- The open request's `context`, sent as the first message's first block, is a user text block like any other: longer than `pastedTextAsFileOverChars`, it is saved as a file too.
