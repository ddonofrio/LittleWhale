# Add the prompt library and the Prompts view

- A new top-level [`prompts/`](../../prompts/README.md) folder holds LittleWhale's prompt library: one Markdown file per prompt, with front matter for its name, source, kind, and when it is used. Its organization is still open.
- `prompts/vendor/` holds the prompts three other projects send to their models, copied verbatim for reference, each folder with its project's license and a `VENDORED.md` naming the source commit:
  - `deepseek-harness/` (184 prompts): from `vendor/deepseek` (MIT): system-prompt sections, tool descriptions, task prompts, reminders, presets, bundled skills, and experimental packages.
  - `kilo/` (138 prompts): from Kilo Code (MIT): the Kilo persona and per-model system prompts, agents, reminders, tasks, tools, and commands; commit `7c44bcc13dec1b7e04470da33e66284eaa30c6f9`.
  - `unsloth-studio/` (181 prompts): from Unsloth Studio (AGPL-3.0): chat system prompts and nudges, tools, tasks, its MCP server, and data recipes; commit `2453070ae4802f4e14ecffd10e593c613a1f70f8`, the same as `vendor/unsloth`.
- The Prompts view of My Little Whale browses the library as folders and prompts, with a path bar; a prompt opens read-only in its own window ([`web/public/prompts.js`](../../web/public/prompts.js)). The server reads the library behind `GET /api/prompts` ([`web/prompt-library.mjs`](../../web/prompt-library.mjs)), accepting only plain paths inside `prompts/`.
- The icon helpers of the views moved from `providers.js` to [`web/public/finder-items.js`](../../web/public/finder-items.js), shared by both views.
- Completeness was checked against the sources: every prompt `.txt` file in Kilo, every paragraph of DeepSeek Harness's rendered system-prompt snapshots, and every prompt-like string in Unsloth Studio is in the library, except test fixtures, text from outside the project (MCP servers, the Cua driver), and code that nothing calls.
- Left for later: the copies are made by hand and do not follow their sources; prompts cannot be edited or added from the view yet.
