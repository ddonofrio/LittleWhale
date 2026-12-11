# notebooks

## What it does

Kilo Code's three notebook tools, on Jupyter notebooks (`.ipynb` files, nbformat 4) in the environment:

- `notebook_read`: a notebook's cells, cell by cell, with the content revision that guards edits, and optionally its saved outputs;
- `notebook_edit`: insert, replace, or delete one cell at a revision, or create an empty notebook; the file is saved;
- `notebook_execute`: run one code cell in the notebook's Jupyter kernel, whose variables persist between runs, and save its outputs into the notebook.

Their library entries are under [`tools/vendor/kilo/code`](../../../tools/vendor/kilo/code/). In Kilo Code, VS Code's editor does the work on its live notebook; here the plugin reads and writes the file and starts the kernel.

## How to use it

Name the tools in an agent's `tools`. `notebook_execute` needs `jupyter` on the PATH; without it the tool is not offered, and the node's notes say `The tool notebook_execute is not offered to Lead: it needs the program jupyter, and this machine has none on its PATH.`

```js
call("notebook_read", { path: "census.ipynb", include_outputs: true })
call("notebook_edit", { path: "census.ipynb", action: "insert", index: 1, kind: "code", source: "x = 41", expected_revision: "content:…" })
call("notebook_edit", { path: "new.ipynb", action: "create" })
call("notebook_execute", { path: "census.ipynb", index: 1, expected_revision: "content:…" })
```

Results are Kilo's JSON, rendered with two-space indentation; past 20,000 characters the model reads `{ truncated, omittedCharacters, preview }` with the first 3,000:

- read: `{ operation: "read", path, revision, cells: [{ index, kind, language, source, execution?: { order, success }, outputs? }], truncated? }`;
- edit: `{ operation: "edit", path, revision, index, action, cell? }`;
- execute: `{ operation: "execute", path, revision, index, status: "success" | "error", outputs, truncated? }`.

An output is `{ mime, text }` for streams (`application/vnd.code.notebook.stdout` and `…stderr`) and text MIME types, `{ mime: "application/vnd.code.notebook.error", name, message, stack }` for an error, and `{ mime, omitted: true }` for anything else, such as an image. A read holds at most 2,000 cells, 64 KiB of each source and 256 KiB of all, 100 outputs a cell, 64 KiB of each output and 256 KiB of all; past them `truncated` is true.

Errors reach the model as `Error: <code>: <sentence>`, with Kilo's codes: `not_found`, `already_exists`, `invalid_cell`, `invalid_path`, `stale_revision` (with the current revision), `unsupported`, `no_kernel`, `timeout`, `cancelled`, `execution_failed`. Arguments Kilo's schema refuses come in Kilo's words, `The notebook_edit tool was called with invalid arguments: the "insert" action requires "kind", "source", "expected_revision", and "index".` and `Please rewrite the input so it satisfies the expected schema.`

The descriptions are Kilo's, with its editor's words replaced ([`texts.mjs`](texts.mjs)): "a live, possibly unsaved VS Code notebook" is "a Jupyter notebook (.ipynb file)"; "Leaves the document dirty." is "Saves the notebook file."; the sentence on a kernel the user selected in VS Code says the cell runs in the notebook's own Python kernel, which keeps its variables between calls, and that its outputs are saved.

| Tool | Class | Test |
|---|---|---|
| `notebook_read` | `valid` | The cells and the revision, without outputs |
| | `outputs` | With `include_outputs`, a stream's text and an image marked omitted |
| | `invalid-arguments` | No path; a path holding NUL, in Kilo's words |
| | `failure` | A missing file is `not_found`; a text file is `unsupported` |
| | `boundary` | With the environment feature, a notebook outside the folder is refused (with `notebook_edit`'s) |
| | `limits` | A 30,000-character cell gives the preview |
| | `live` | A live small model reads a notebook to answer a question |
| `notebook_edit` | `valid` | An insert at the revision read saves the file and returns the new revision |
| | `create` | `create`, then an insert at the revision it returned |
| | `delete` | A replace, then a delete at the new revision |
| | `invalid-arguments` | An insert without `kind` and `source`; a delete without `expected_revision` |
| | `failure` | A stale revision, an index past the last cell, `create` over a file: the file is unchanged |
| | `live` | A live small model adds a markdown cell |
| `notebook_execute` | `valid` | A cell prints and returns `42`; the outputs and execution count are saved |
| | `kernel-state` | `x = 41`, then `x + 1` is `42`; `1 / 0` is an error output with status `error` |
| | `invalid-arguments` | No revision; a negative index |
| | `failure` | A stale revision, a markdown cell, a kernel host that cannot import ipykernel (`no_kernel`) |
| | `boundary` | With the environment feature, a notebook outside the folder is refused |
| | `unavailable` | Without `jupyter` on the PATH, the tool is not offered |
| | `jupyter`, `limits`, `live` | Manual, below |

The scripted tests of `notebook_execute` put a `jupyter` script naming this machine's Python on the PATH and a stand-in for ipykernel's in-process kernel manager ([`e2e/fake_manager.py`](e2e/fake_manager.py)) in the environment, where kernel.py imports it: they test the engine's side (starting the host, the protocol, saving outputs, the errors), not Jupyter.

### Manual tests

On a machine with Jupyter (`pip install jupyter`, so that `jupyter` is on the PATH and its Python has `ipykernel`):

- `jupyter`: in a node whose agent has `notebook_read`, `notebook_edit`, and `notebook_execute`, create a notebook, insert `import sys; print(sys.version)` and `x = 6 * 7`, then `x`; run the three cells in order. The second run's result has no output, the third `{ mime: "text/plain", text: "42" }`, and the saved file shows execution counts 1, 2, 3. A cell `from IPython.display import display, HTML; display(HTML("<b>hi</b>"))` gives a `text/html` output.
- `limits`: run a cell `import time; time.sleep(600)` with the tool-call-timeout feature's `toolTimeout` above 540: after 9 minutes the result is `Error: timeout: the cell ran longer than 9 minutes and was stopped; …`, and the next run starts a new kernel (`x` is undefined).
- `live`: `LITTLEWHALE_E2E=live` with a test like [`e2e/live.e2e.mjs`](e2e/live.e2e.mjs)'s, asking the model to run the notebook's code cell and say what it printed; check `notebook_execute` was called.

## How it works

[`plugin.mjs`](plugin.mjs), in the agent's preset, registers the tools the agent has. A relative path resolves against the session's working folder; whether a path outside the environment may be used is the [environment](../../features/environment/README.md) feature's, through the `paths: ["path"]` each tool declares. [`notebook.mjs`](notebook.mjs) holds the rules as plain functions: parsing nbformat, the cells in Kilo's shape (a raw cell is a code cell of language `raw`, as VS Code shows it; a code cell's language is its `metadata.vscode.languageId`, else the notebook's), the revision (`content:` and a SHA-256 over each cell's kind, language, and source, so outputs do not change it), one edit (a replaced code cell loses its outputs), the outputs of a run, the limits, and the rendering. Files are written as nbformat writes them, one-space JSON with a final newline.

`notebook_execute` checks the revision and the cell (a code cell, in Python), then runs it in the session's kernel host for that notebook, started on first use ([`kernel.mjs`](kernel.mjs)): `/usr/bin/env PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8 <python> -u -c <kernel.py>`, wrapped by the `sandbox` service under the session's policy, as the python tool's process is, in the notebook's folder. `<python>` is the interpreter the `jupyter` script names on its first line, else `python3`. [`kernel.py`](kernel.py) starts ipykernel's in-process kernel (`InProcessKernelManager`), which every Jupyter installation has and which needs no sockets, so it runs under the OS sandbox's network rules and leaves no socket in the environment for the sandbox's scan to refuse. It answers one JSON line per cell with the kernel's reply and its iopub messages; its own stdout points at stderr so the cell cannot write into the protocol. The host must answer within 60 seconds and a cell within 9 minutes (Kilo's extension's limits); a time-out or a cancel ends the host, and the next run starts another. After the run, the file is read again: if the cells changed meanwhile, the run is `stale_revision` and nothing is saved; otherwise the outputs and execution count are written into the cell. The hosts end with their session and with the plugin.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): from `packages/opencode/src/kilocode/tool/notebook-host.ts`, the tools' names, parameters, descriptions, the rules of which fields each edit needs and their texts, the 200,000-character source limit, and `render` with its 20,000-character limit and 3,000-character preview; from `src/kilocode/notebook/protocol.ts`, the result and output shapes, the path rule, and the error codes; from `src/tool/tool.ts`, the invalid-arguments text. The extension's behavior (revisions, limits, the empty notebook, execution limits) follows the scouts' report of Kilo's VS Code extension, which is not vendored; its error sentences are LittleWhale's.

## Limits

- The kernel is ipykernel's in-process kernel: only Python notebooks run, and a cell's `input()` is not answered. The notebook's own kernelspec is not used.
- `notebook_execute`'s `jupyter`, `limits`, and `live` classes are tested by hand; this suite's machine may have no Jupyter.
- A kernel host lives until its session ends; it is not stopped when idle.
- The read is of the file on disk; a notebook open in an editor with unsaved changes is read as last saved, and the editor may overwrite what the tools wrote.
- The extension's exact error sentences and its handling of a source past 64 KiB are not known; a source past it is cut in a read and marked `truncated`.
