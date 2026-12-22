---
name: browser_scroll tool
source: engine/tools/browser/texts.mjs; Unsloth Studio's description (prompts/vendor/unsloth-studio/tools/browser-scroll.md) with the mouse wheel, `notches` and a point
kind: tool
used: Sent as the description of the `browser_scroll` tool.
---

Scroll the page up or down by about a screen, or bring an element (ref) into view. It turns the mouse wheel, so a page that uses the wheel for something else does that. Returns what is then on screen.

## Parameters

- direction: (enum: down, up)
- ref: (string)
- notches: How far the wheel turns, instead of a screen. 1 is the smallest turn.
- x: Where the mouse is, as in browser_click. Left out, the middle of the page.
- y: (number)
