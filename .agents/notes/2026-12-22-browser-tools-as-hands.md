# The browser tools do what a person's hands do

In its third trial Mini Coder's checker flew a 3D map by hand for the first time, and four things of the tools stood in its way, each in the run's trace.

- `browser_press_key` took fourteen keys, and refused the page's shortcut `m`. It now presses any key a US keyboard has but the number pad, or several together, and `browser_hold_key` is the same press kept down for a time, which it now requires. Both read a key with one function (`keysOf` in [`request.mjs`](../../engine/tools/browser/request.mjs)). A function key outside a field asks on a site as a letter does, and the clipboard's other shortcuts (Insert and Delete with Shift) are refused with the first ones.
- `browser_drag` with a `ref` and a point took the ref without a word, so the drag began on a button and the map did not turn. A place given twice is now refused, for every tool that takes one, and so is a drag that ends where it starts.
- `browser_screenshot` can keep its picture in a file, by `path`. Each checker is a fresh agent, so before and after could not be compared by anyone. A model without vision may keep a picture too: it exists whoever looks at it. A tool that only reads unless it is given a file to write is a new kind of [declaration](../../engine/definition/arguments.mjs) (`writes`), so that looking stays allowed in read-only and plan modes and writing does not.
- A snapshot shows the words on a control that its accessible name leaves out, as `text="23 m"`: the page's height was on a button whose label hid it.

`browser_press_key` and `browser_screenshot` are now LittleWhale's adaptations, so their files moved in the [tool library](../../tools/README.md). The [Architect's reference](../../references/README.md) names the first by its path through the Work Checker. Only its reading print was written again: with the old path the print was the recorded one, and the Work Checker did not run in either example. [references/DEVELOPMENT.md](../../references/DEVELOPMENT.md) says when that is right.

The tests were written and not run, by the maintainer's order; the live ones were not run either.
