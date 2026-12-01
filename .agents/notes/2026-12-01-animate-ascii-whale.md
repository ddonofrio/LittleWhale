# Animate the LittleWhale mascot in ASCII

- Replaced the centered "LittleWhale" text of the [Web interface](../../web/README.md) with the mascot from [`web/public/assets/LittleWhale.svg`](../../web/public/assets/LittleWhale.svg), rendered as colored ASCII on a canvas by [`web/public/wallpaper.js`](../../web/public/wallpaper.js) (then `whale.js`). The SVG is rasterized in the browser, reduced to one character per cell, and keeps its own colors.
- The mascot bobs, sways its tail, blows its spout, and has a shimmer and churning glyphs passing across it. With reduced motion it is drawn still.
- Changed the page background to dark gray (`#1E1E22`).
- Added the LittleWhale artwork under [`web/public/assets/`](../../web/public/assets/) and set `little-whale-logo.png` as the app icon.
- Shrank the mascot, centered it on its drawn bounds, and drew it at half opacity.
- [`web/server.mjs`](../../web/server.mjs) sends `Cache-Control: no-store`, so reloads always pick up changes.
- Documented the four main UI colors (dark `#1E1E22` as the UI's black, light `#DDDDDD` as its white, after macOS dark-mode label text, purple `#3B21A0`, lilac `#BDAAF1`) in the [Web README](../../web/README.md#palette) and defined them as CSS custom properties.
