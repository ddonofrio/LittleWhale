# tool-argument-elision

## What it does

Once an agent's prompt is over the compaction threshold, the large arguments of the tool calls that already got their answer are sent as short receipts: a completed `write` of 5000 characters reads `<5000 chars of arguments you sent, already written to notes/a.md; elided to save room. Not tool output; the file on disk holds it.>`. Path arguments stay; a call whose arguments total under 1024 characters is left whole; leaves of 256 characters and more go (1024 when the total is smaller, 110 for a refused call, which gets `…this call was refused before it ran and nothing was written`). The receipt is the same in every later request, and the session log keeps the arguments whole. A later call that copies a receipt into its arguments is refused before it runs.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `elideToolArguments` | toggle, per agent | on, off | on | off | off | on |

Mount it with `token-budget`, `compaction-triggers`, and `compaction-strategy`: receipts start when the pressure check calls it.

Behaviors: `write-receipt`, `refused-receipt`, `paths-and-small-kept`, `byte-stable`, `receipt-refused`, `under-pressure`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleArgumentElision.beforeCompaction`, which compaction-triggers calls first among its reliefs: it records `plugin:littlewhale/tool-argument-elision` `{ kind: "elided", through, calls }`, meaning the answered calls in assistant messages before seq `through` (the newest surface node then) are sent with receipts; the record is folded into a session projection (`littlewhaleArgumentElision`), so a restarted node keeps it. Around each request (`llm/stream`) it sets the request field `elidedArguments` with each call's id, a digest of its arguments, and its receipt's kind (written, neutral, refused, from its answer); the gateway transform ([transforms.mjs](transforms.mjs)) computes the receipt from the arguments it sees and puts it in when the digest matches. What the receipts save is priced for the token budget (a negative addition). `tools/pre-execute` refuses a call with a receipt in its arguments (an edit's `old_string` may hold one). The receipt, the phrases, and the refusal are [rules.mjs](rules.mjs).

## What it took from which project

Ported from Unsloth Studio (AGPL-3.0, commit 2453070), `context_window.py`: `_compacted_arguments` (floors, path keys, phrases, the size-only receipt for arguments that are not JSON), `compaction_receipt_field`, `_reply_proves_a_write`, `_reply_shows_execution`, and `compact_completed_tool_arguments` (answered calls, the last message kept); and the refusal of `tools.py`. LittleWhale's `write`, `edit`, and `apply_patch` take the place of `edit_file`, and LittleWhale's refusals ("was refused", "was not run") join the replies that show a call did not run.

## Limits

- Receipts reach only Chat Completions routes; another route sends the arguments whole.
- The token budget anchors on the provider's usage, which counts the receipts once they are sent; the saving is subtracted again on top of that anchor, so the measure can run low after the first request with receipts.
- The request field carries about 50 bytes a call in a request header.
