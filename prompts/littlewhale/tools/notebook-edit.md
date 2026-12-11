---
name: notebook_edit tool
source: engine/tools/notebooks/texts.mjs; Kilo Code's description (prompts/vendor/kilo/tools/notebook-edit.md) with VS Code's live notebook named as the .ipynb file, which is saved
kind: tool
used: Sent as the description of the `notebook_edit` tool.
---

Insert, replace, delete, or create cells in a Jupyter notebook (.ipynb file). To build a notebook from scratch, do not hand-write a .ipynb file: call this tool with action create, then insert cells one at a time, then run them with notebook_execute. Cell outputs are produced only by notebook_execute; never author outputs yourself. insert/replace/delete operate on one cell and require expected_revision and index. create makes a new empty .ipynb at path (the parent directory must exist) and returns its initial revision so you can then insert cells. Paths may be request-directory-relative or safe absolute paths. Pass the latest opaque revision from notebook_read or the previous successful edit unchanged. A stale_revision error requires a fresh read; never blindly retry an index-based edit. Saves the notebook file.

## Parameters

- path (required): Notebook path relative to the request directory, or an absolute path that resolves inside the request directory
- expected_revision: Required for insert, replace, and delete. Omit for create, which has no prior revision.
- index: Zero-based cell index. Required for insert, replace, and delete. Ignored for create.
- action (required): insert and replace require kind and source; delete ignores cell fields; create makes a new empty .ipynb at path and ignores cell fields, index, and expected_revision
- kind: Cell kind. Required for insert and replace.
- language: (no description)
- source: Cell source. Required for insert and replace.
