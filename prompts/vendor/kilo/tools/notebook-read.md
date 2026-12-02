---
name: Notebook read tool
source: packages/opencode/src/kilocode/tool/notebook-host.ts:49
kind: tool
used: Sent as the description of the `notebook_read` tool in the VS Code client when experimental native notebook tools are enabled.
---

Read a live, possibly unsaved VS Code notebook using a request-directory-relative path or a safe absolute path inside that directory. Returns an opaque content revision for edits; outputs are omitted unless include_outputs is true. Use notebook_edit to create a notebook or change its cells, and notebook_execute to run a cell and generate its outputs.

## Parameters

- path: (no description)
- include_outputs: Include bounded text and error outputs. Defaults to false.
