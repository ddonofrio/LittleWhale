# Same path bar in every folder view

The Agents, Swarms, Harnesses, and Workflows views lost the "Back" icon they showed inside their LittleWhale folder. They now show the path bar of the Prompts and Tools views (`Agents › LittleWhale`), whose crumbs go back, and take Backspace or Alt+Up to go up one folder, like those views.

- [library-view.js](../../web/public/library-view.js) exports the path bar as `pathBar`; `renderLibrary` uses it unchanged.
- [builtin-items.js](../../web/public/builtin-items.js) draws the same `pathBar` above the view's list instead of the back icon.
