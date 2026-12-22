---
name: browser_hold_key tool
source: engine/tools/browser/texts.mjs
kind: tool
used: Sent as the description of the `browser_hold_key` tool.
---

Hold a key down for some seconds, where the page acts for as long as the key is down, or tap a letter the page uses as a shortcut. Returns what is then on screen.

## Parameters

- key (required): A letter, a digit, a sign, or a key browser_press_key names; or several held together, such as "Shift+w".
- seconds: How long to hold it, up to 10. Left out, it is tapped.
