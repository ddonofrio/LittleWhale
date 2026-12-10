# Add Reset to Factory Defaults to My Little Whale

- A right click on the My Little Whale desktop icon now also offers **Reset to Factory Defaults** ([`web/public/desktop.js`](../../web/public/desktop.js)). It asks first in a modal dialog with a **Delete providers also** checkbox, unticked by default, then reloads the page.
- `POST /api/reset` ([`web/server.mjs`](../../web/server.mjs)) stops every run ([`web/runs-api.mjs`](../../web/runs-api.mjs)) and deletes everything in the LittleWhale home folder (agents, swarms, harnesses, workflows, runs, logs, environments, memories, settings, the desktop layout) except `providers.json`, which `{"providers": true}` deletes too. Folders outside the home folder, such as run environments the user chose, are left alone.
- The yes-or-no dialog of the Swarms view moved to [`web/public/dialog.js`](../../web/public/dialog.js), with an optional checkbox, so both use the same dialog.
- Checked with Playwright against a server with a test home, with the box unticked (only `providers.json` left) and ticked (nothing left).
