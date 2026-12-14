# Kanban among the default favourites

Kanban became a default favourite, placed right below Runs: `DEFAULT_FAVORITES` in [`web/public/favorites.js`](../../web/public/favorites.js) now ends with `"workflows", "runs", "kanban", "logs"`. A saved list of favourites is read exactly as it is; no code looks at the old default.

- **Tests.** [`web/tests/api.test.mjs`](../../web/tests/api.test.mjs) gained "a fresh home has Kanban after Runs", which starts a server on a new temporary home and reads `GET /api/desktop`; it failed with `logs` after `runs` before the change. "desktop favorites keep their order and an empty list across independent layout edits" now expects the new default list.
- **Documentation.** [`web/README.md`](../../web/README.md) lists the default shortcuts with Kanban between Runs and Logs. The user guide's page, `docs/desktop.md`, is left to the change that updates the guide.
