# LittleWhale Web

The Web interface of LittleWhale. For now it shows the LittleWhale mascot, drawn from [`public/assets/LittleWhale.svg`](public/assets/LittleWhale.svg), as animated ASCII on a dark gray page.

Run it from the repository root:

```sh
npm run start:web
```

It serves on `http://127.0.0.1:5173`; set `HOST` or `PORT` to change that. [`server.mjs`](server.mjs) serves [`public/`](public/) at `/`.

## Brand assets

[`public/assets/`](public/assets/) holds the LittleWhale artwork:

| File | Contents |
|---|---|
| `LittleWhale.svg` | The mascot as vector art, source of the ASCII whale |
| `little-whale-logo.png` | The mascot, 603×603; the app icon (favicon and Apple touch icon) |
| `little-whale-logo-text.png` | The mascot with the LittleWhale name, 1637×571 |

## Palette

The UI uses four main colors, taken from the mascot. They are defined as CSS custom properties in [`public/index.html`](public/index.html).

| Color | Hex | Variable | Use |
|---|---|---|---|
| Dark | `#1E1E22` | `--lw-dark` | The UI's black: page background and darkest tone |
| Light | `#DDDDDD` | `--lw-light` | The UI's white: primary text, the mascot's eye and smile. It matches macOS dark-mode label text (`labelColor`, white at 85% opacity) |
| Purple | `#3B21A0` | `--lw-purple` | Brand color: the mascot's body |
| Lilac | `#BDAAF1` | `--lw-lilac` | Accent: the mascot's belly, fins, and spout |

Pure black and pure white are not used.
