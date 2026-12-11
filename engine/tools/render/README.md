# render

## What it does

Shows things to the person; the client draws them:

- `present` records files as the session's deliverables and asks the client to show them.
- `chart` asks the client to draw a chart from a Chart.js v4 configuration.
- `render_html` asks the client to draw a self-contained HTML page, sandboxed.

## How to use it

```js
agents: [{ id: "writer", tools: ["write", "present", "chart", "render_html"], … }]
// and the client says what it draws:
engine.open({ definition, environment, client: { shows: ["file", "chart", "html"] } })
```

`chart` needs a client whose `shows` holds `chart`, and `render_html` one whose `shows` holds `html` (their `needs.shows`, which compile checks as it checks every need); otherwise a note says so: `The tool chart is not offered to Lead: it needs a client that shows charts (client.shows "chart"), and this node's client does not.`

| Tool | Parameters | Classes |
|---|---|---|
| `present` | `files`: 1 to 8 of `{ path, description }` | `valid`, `invalid-arguments`, `failure`, `limits`, `live` |
| `chart` | `title`; `description`; `spec`, a Chart.js v4 configuration as a JSON string | `valid`, `area`, `unavailable`, `invalid-arguments`, `live` |
| `render_html` | `code`, a whole HTML document; `title` | `valid`, `network`, `unavailable`, `invalid-arguments`, `live` |

The `show` events ([api.md](../../docs/api.md#show-events)):

- `present`: a show event of files, each with its description (or `null`), for each successful call; [`show.mjs`](show.mjs) takes the files from the result and [`runtime/shown-files.mjs`](../../runtime/shown-files.mjs) gives them their shape.
- `chart`: `{ what: "chart", session, call, library: "chart.js@4", title, description, spec }`. `spec` is the parsed configuration, with `type: "area"` turned into `line` with `fill: true` on each dataset that does not say otherwise; `description` is `null` when not given. The model reads the configuration back as JSON. A spec that is not JSON, or lacks `type` or `data`, is refused with Kilo Code's advice to write a mermaid block for diagrams instead, and nothing is drawn.
- `render_html`: `{ what: "html", session, call, title, html, sandbox: "allow-scripts", network }`. `html` is the document as the model wrote it; `title` is trimmed and cut at 120 characters, or `null`; `network` says whether the page's code fetches, loads from, opens a socket to, or navigates to an address (Unsloth Studio's test). The model reads `Rendered HTML canvas: <title>. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.`; empty code is refused with `render_html requires a non-empty code string.` A second `render_html` in one turn is the tool-call-caps feature's (once per turn by default).

Class notes: `area` is the one normalization of a chart; `network` a page that reaches the network, marked in its event; `unavailable` a client that does not draw the kind. `chart` and `render_html` have no `failure`, `boundary`, or `limits`: they read no file, reach nothing, and run nothing on the engine's side; the client draws what they send.

## How it works

`compile` mounts DeepSeek Harness's `@deepseek-ai/dsh-tool-present` (row `tool-present`) and the family's plugin (`plugin.mjs`, row `littlewhale-render`) for `present`, and the tools plugin ([tools-plugin.mjs](tools-plugin.mjs), row `littlewhale-render-tools`) for `chart` and `render_html`, given the tools the client draws. The plugin listens for `present`'s results and emits `show` with the data `show.mjs` builds from them; the tools plugin checks a call with [chart.mjs](chart.mjs) or [html.mjs](html.mjs), emits `show` through the bridge, and returns the project's result. Their descriptions and parameters are Kilo Code's and Unsloth Studio's, read from the prompt and tool libraries (`prompts/vendor/kilo/tools/chart.md`, `prompts/vendor/unsloth-studio/tools/render-html.md`).

## What it took from which project

`present` is DeepSeek Harness's (MIT); the `show` events are LittleWhale's. `chart` is ported from Kilo Code (`vendor/kilo/packages/opencode/src/kilocode/tool/chart.ts`, commit 7c44bcc, MIT): its parameters, description, checks, refusal texts, and the `area` remap. `render_html` is ported from Unsloth Studio (`studio/backend/core/inference/tools.py`, commit 2453070, AGPL-3.0: `RENDER_HTML_TOOL`, `_render_html_result`, `_RENDER_HTML_NETWORK_RE`); Unsloth Studio's client draws the page in an iframe with `sandbox="allow-scripts"`, which the event asks of every client.

## Limits

- `boundary` is not declared for `present`: the environment feature's rule does not read `present`'s `files[].path`, so a file outside the environment can be presented. The rule belongs to that feature.
- Kilo Code answers a bad chart spec as a plain result; here it is an error result, so the model sees it failed.
- `network` is a static scan of the page's text, as Unsloth Studio's is: code it cannot read (a worker's script, a built string) may reach the network unmarked. Asking before such a page is drawn is the risk classifier's job, not this family's.
