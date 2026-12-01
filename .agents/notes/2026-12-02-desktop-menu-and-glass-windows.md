# Add the desktop menu and glass windows

- A right click on the empty desktop opens a context menu, built by the new [`web/public/menu.js`](../../web/public/menu.js). Its only command, **Arrange Icons**, moves every icon back to its starting place and clears the saved layout through the new `DELETE /api/desktop/icons` route in [`web/server.mjs`](../../web/server.mjs).
- Windows and menus became tinted glass in [`web/public/desktop.css`](../../web/public/desktop.css): a translucent lilac-to-purple fill that blurs the wallpaper behind it. The purple border and its glow moved to a separate `.window-edge` layer, because a filter on an ancestor of the glass keeps `backdrop-filter` from seeing the desktop. Window text is now light on the glass.
- A selected icon's label is now purple on lilac instead of light on purple.
- Icon positions were already saved when dragged; the server must be restarted after pulling this change for the layout routes to answer.
