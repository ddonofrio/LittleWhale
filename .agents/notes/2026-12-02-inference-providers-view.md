# Add the Inference Providers view and open My Little Whale at the top left

- The **Providers** location of the My Little Whale window is now **Inference Providers** ([`web/public/my-little-whale.js`](../../web/public/my-little-whale.js)). Its view explains that these are the inference providers the user can use with their agents, and shows a first item, **Add Provider**: a folder icon with a plus, laid out like a desktop icon. The item does nothing yet. The other locations keep "Nothing here yet."
- `openWindow` in [`web/public/window.js`](../../web/public/window.js) takes an optional `at` point for the window's top-left corner, kept inside the desktop; windows without one still open centered.
- My Little Whale is the main window, and others will open beside it, so it now opens at the top left, just right of its icon's starting place ([`web/public/desktop.js`](../../web/public/desktop.js)).
- The Locations list gained **Swarms**, with an icon of linked dots, right after Agents; Tools moved to just before Agents.
- The Add Provider icon is a large plus extruded down and right, in lilac on purple, instead of a folder with a plus.
- The sidebar names the location **Providers**; its view keeps the title **Inference Providers** (a location's `title` heads its view when it differs from its sidebar `label`).
- The Models view says that it lists the models of the configured inference providers, in place of "Nothing here yet." It lists nothing yet.
