# LittleWhale Web

The Web interface of LittleWhale: a desktop in the browser. Icons sit on a wallpaper, and opening one shows a window.

Run it from the repository root:

```sh
npm run start:web
```

It serves on `http://127.0.0.1:5173`; set `HOST` or `PORT` to change that.

## Desktop

| Piece | File | What it does |
|---|---|---|
| Wallpaper | [`public/wallpaper.js`](public/wallpaper.js) | Draws the mascot from [`public/assets/LittleWhale.svg`](public/assets/LittleWhale.svg) as animated ASCII on the dark background |
| Icons | [`public/desktop.js`](public/desktop.js) | A click selects an icon, dragging moves it, and a double click (or Enter) opens it. A right click on the empty desktop opens the desktop menu |
| Menus | [`public/menu.js`](public/menu.js) | A context menu opens at the pointer and closes on Escape or a click elsewhere. The desktop menu has **Arrange Icons**, which puts every icon back in its starting place |
| Windows | [`public/window.js`](public/window.js) | A window of tinted glass opens from its icon, drags by its bar, and closes with its button or Escape |
| My Little Whale | [`public/my-little-whale.js`](public/my-little-whale.js) | The content of the My Little Whale window: a Finder-style sidebar whose **Locations** section lists Providers, Models, Prompts, Agents, Tools, Harnesses, Workflows, and Logs, beside a view of the selected location |
| Styles | [`public/desktop.css`](public/desktop.css) | The palette and the look of icons and windows |

The first icon is **My Little Whale**, the entry point to the agent manager. Its window shows a sidebar of locations; each location's view is empty for now.

## Saved layout

Icon positions are kept by the server, not by the browser, so the desktop looks the same from any browser and after a restart. [`server.mjs`](server.mjs) stores them in `~/.littlewhale/desktop.json`; set `LITTLEWHALE_HOME` to use another folder.

| Request | Effect |
|---|---|
| `GET /api/desktop` | Returns the layout: `{"icons": {"<id>": {"x": 0, "y": 0}}}` |
| `PUT /api/desktop/icons/<id>` | Stores one icon's position from a JSON body `{"x": 0, "y": 0}` |
| `DELETE /api/desktop/icons` | Forgets every icon position, so icons return to their starting places (Arrange Icons) |

Positions are in pixels from the top-left corner. An icon that would fall outside a smaller viewport is shown at the nearest edge, and its saved position is kept.

## Brand assets

[`public/assets/`](public/assets/) holds the LittleWhale artwork:

| File | Contents |
|---|---|
| `LittleWhale.svg` | The mascot as vector art, source of the wallpaper |
| `little-whale-logo.png` | The mascot, 603×603; the app icon (favicon and Apple touch icon) and the My Little Whale desktop icon |
| `little-whale-logo-text.png` | The mascot with the LittleWhale name, 1637×571 |

## Palette

The UI uses four main colors, taken from the mascot. They are defined as CSS custom properties in [`public/desktop.css`](public/desktop.css).

| Color | Hex | Variable | Use |
|---|---|---|---|
| Dark | `#1E1E22` | `--lw-dark` | The UI's black: wallpaper background and darkest tone |
| Light | `#DDDDDD` | `--lw-light` | The UI's white: primary text, the mascot's eye and smile. It matches macOS dark-mode label text (`labelColor`, white at 85% opacity) |
| Purple | `#3B21A0` | `--lw-purple` | Brand color: the mascot's body, window frames and title bars |
| Lilac | `#BDAAF1` | `--lw-lilac` | Accent: the mascot's belly, fins, and spout; the selected icon's label and the tint of the windows' glass |

Pure black and pure white are not used.
