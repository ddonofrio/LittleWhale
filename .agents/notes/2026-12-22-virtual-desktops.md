# Add a row of desktops: Advanced View and User View

LittleWhale had one desktop, `#desktop`, which every module that opens a window looked up by its id. To give a user's activities a place of their own without hiding the engineering, the page now holds an ordered row of desktops: Advanced View on the left, the desktop as it was, and User View, which LittleWhale opens on.

- [`desktops.js`](../../web/public/desktops.js) is the manager. It keeps the row, shows one desktop, and leaves the others in the page, hidden and `inert`, so a desktop's windows, their state, and its focus are there on return, and nothing asks the server for anything. It knows no desktop by name: [`start.js`](../../web/public/start.js) lists them, and a third is one more entry.
- [`desktop-switcher.js`](../../web/public/desktop-switcher.js) is the way between them: small dots on the top edge that open into names under the mouse, with a tap, or with Enter, and Ctrl+Alt+Left and Right. The issue left the control undecided, so it uses only the manager's methods and can be replaced alone. A control wholly hidden until the pointer nears the edge was left out, since touch has no such approach and nobody would find it.
- [`user-view.js`](../../web/public/user-view.js) draws a shell: a welcome, an empty content region, and a note that leads to Advanced View while the region is empty.
- Every module that opened a window or a menu on `#desktop` now opens it on the desktop shown. [`window.js`](../../web/public/window.js) places and focuses windows within their own desktop; a window's id stays unique across desktops, so one item is never edited in two windows, and asking for one open elsewhere goes to it.
- The windows a run opens by itself, when it needs the user or finishes, open on Advanced View. When another desktop is shown it stays, and the switcher's dot of Advanced View lights until it is visited, because moving the user, or putting a technical canvas on User View, would interrupt what they do there.

[`desktops.test.mjs`](../../web/tests/desktops.test.mjs) covers the manager and [`desktops.e2e.mjs`](../../web/tests/e2e/desktops.e2e.mjs) the page in a real browser.

Left for later: User View's content, Coder among it, which has an issue of its own; and whether the desktop shown last should be remembered, since each load of the page starts on User View.
