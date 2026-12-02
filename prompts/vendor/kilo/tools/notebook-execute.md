---
name: Notebook execute tool
source: packages/opencode/src/kilocode/tool/notebook-host.ts:199
kind: tool
used: Sent as the description of the `notebook_execute` tool in the VS Code client when experimental native notebook tools are enabled.
---

Execute one explicit code cell in a live VS Code notebook using a request-directory-relative or safe absolute path. Pass the latest opaque content revision unchanged. Execution requires a kernel already selected by the user; the tool never reveals the notebook or opens a kernel picker.

## Parameters

- path: (no description)
- expected_revision: Opaque content revision returned by notebook_read or the previous successful notebook_edit
- index: Zero-based cell index
