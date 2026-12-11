---
name: notebook_read tool
source: engine/tools/notebooks/texts.mjs; Kilo Code's description (prompts/vendor/kilo/tools/notebook-read.md) with VS Code's live notebook named as the .ipynb file
kind: tool
used: Sent as the description of the `notebook_read` tool.
---

Read a Jupyter notebook (.ipynb file) using a request-directory-relative path or a safe absolute path inside that directory. Returns an opaque content revision for edits; outputs are omitted unless include_outputs is true. Use notebook_edit to create a notebook or change its cells, and notebook_execute to run a cell and generate its outputs.

## Parameters

- path (required): Notebook path relative to the request directory, or an absolute path that resolves inside the request directory
- include_outputs: Include bounded text and error outputs. Defaults to false.
