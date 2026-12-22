# An agent drives a page with real input

The browser's keys, wheel, and mouse at a point were events the page's script made up, as in Unsloth Studio. A key went down and up in the same instant, so a page that moves while a key is held saw nothing; `browser_scroll` moved the page without turning the wheel, so a page that uses the wheel did not react; there were no letters; and a page that captures the pointer never learned that a made-up press had ended.

- Keys, the wheel, moves, drags, and clicks at a point are now the browser's own input ([`input.mjs`](../../engine/tools/browser/input.mjs)). The page's script checks what is at the point right before the mouse is pressed or let go, so the policy's questions hold as before.
- `browser_hold_key`, LittleWhale's own, holds any key or several together for up to ten seconds, or taps them. `browser_press_key` keeps Studio's shape: extending it would have moved it to LittleWhale's part of the library, which changes the path the board's agents name and voids the Architect's [stored reference](../../references/README.md). None of the three projects has a tool that holds a key in a page: Kilo Code's `browser_open` only opens one, in its editor.
- `browser_scroll` turns the wheel, about a screen as before or by `notches`, over the middle of the page or a point.
- A letter outside a field is a shortcut that nothing names, so on a site it asks once, as an unlabelled click does; a key in a password field, and the clipboard's shortcuts, are refused. In the project's own pages nothing asks.
- [Mini Checker](../../agents/littlewhale/mini-coder/mini-checker.json) has the scroll, drag, mouse and held-key tools.

`browser_press_key` with Enter no longer adds `Submitted the form.`: the page it leads to says so. Tried on a real 3D page with only Mini Checker's tools: one second of a held key moved the view by the same distance each time, within a few centimetres.

Left for later: a click by ref, typing, and choosing still go through the page's script; and the live tests, `browser_hold_key`'s among them, were not run.
