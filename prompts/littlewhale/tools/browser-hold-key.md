---
name: browser_hold_key tool
source: engine/tools/browser/texts.mjs
kind: tool
used: Sent as the description of the `browser_hold_key` tool.
---

Hold a key down for some seconds, where the page acts for as long as the key is down, such as moving in a map or a game. Returns what is then on screen.

## Parameters

- key (required): A letter, a digit, a sign, F1 to F12, or Enter, Escape, Tab, Backspace, Delete, Insert, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home or End; or up to four together, such as "Shift+w".
- seconds (required): How long to hold it, up to 10.
