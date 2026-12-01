# Add the desktop: icons, windows, and a saved layout

- Turned the [Web interface](../../web/README.md) into a desktop. The ASCII whale became its wallpaper: `web/public/whale.js` was renamed to [`web/public/wallpaper.js`](../../web/public/wallpaper.js), and the page styles moved to [`web/public/desktop.css`](../../web/public/desktop.css).
- Added desktop icons in [`web/public/desktop.js`](../../web/public/desktop.js): a click selects, dragging moves, and a double click or Enter opens. The first icon is "My Little Whale", the entry point to the agent manager.
- Added windows in [`web/public/window.js`](../../web/public/window.js): lilac inside a purple frame with cut corners, opening from the icon, draggable by the bar, closed with the button or Escape. The My Little Whale window is empty for now; it will list icons later.
- Icon positions are saved by [`web/server.mjs`](../../web/server.mjs) in `~/.littlewhale/desktop.json` (`LITTLEWHALE_HOME` overrides the folder) through `GET /api/desktop` and `PUT /api/desktop/icons/<id>`, so the layout survives a change of browser and a restart.
- `web/server.mjs` also answers `/favicon.ico` with the app icon.
