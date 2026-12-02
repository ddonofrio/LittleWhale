---
name: Elided tool argument receipts
source: studio/backend/core/inference/context_window.py:511
kind: system
used: Replaces large string arguments of earlier tool calls in the history when the context fit compacts them, so the model knows what was removed.
---

## Call refused before it ran

<{{n}} chars of arguments you sent, elided; this call was refused before it ran and nothing was written>

## edit_file call that wrote the file

<{{n}} chars of arguments you sent, already written{{where}}; elided to save room. Not tool output; the file on disk holds it.>

## Other completed calls (and edit_file old_string)

<{{n}} chars of arguments you sent, elided to save room; the call already ran. Not tool output>

## Notes

`where` is ` to {{path}}` when the call's path is short enough, otherwise empty. For unparseable arguments the same phrases appear without angle brackets.
