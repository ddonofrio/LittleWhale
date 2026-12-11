---
name: notebook_execute tool
source: engine/tools/notebooks/texts.mjs; Kilo Code's description (prompts/vendor/kilo/tools/notebook-execute.md) with VS Code's live notebook and kernel named as the .ipynb file and the kernel the engine starts
kind: tool
used: Sent as the description of the `notebook_execute` tool.
---

Execute one explicit code cell in a Jupyter notebook (.ipynb file) using a request-directory-relative or safe absolute path. Pass the latest opaque content revision unchanged. The cell runs in the notebook's own Python kernel, which keeps its variables between calls; its outputs are saved into the notebook.

## Parameters

- path (required): Notebook path relative to the request directory, or an absolute path that resolves inside the request directory
- expected_revision (required): Opaque content revision returned by notebook_read or the previous successful notebook_edit
- index (required): Zero-based cell index
