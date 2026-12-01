# Add the root Web interface

- Added LittleWhale's first own application at the repository root: [`web/`](../../web/), a black page showing "LittleWhale" centered in Consolas.
- Added a root [`package.json`](../../package.json) with `start:web`, which runs [`web/server.mjs`](../../web/server.mjs), a dependency-free Node static server on `127.0.0.1:5173` (`HOST` and `PORT` override it).
- The page is static for now; connecting it to the Host API is left for later.
