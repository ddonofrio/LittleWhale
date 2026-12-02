---
name: read tool
source: packages/fs/tool-fs/src/read.ts:78
kind: tool
used: Tool schema sent to the model when tool-fs is loaded with the read tool enabled.
---

Read a UTF-8 text file and return line-numbered content.

## Parameters

- file_path: Path to read, resolved by the filesystem backend.
- offset: 1-based first line to return. Defaults to 1.
- limit: Maximum number of lines to return. Defaults to {{caps.limit}}.

## Placeholders

{{caps.limit}}: the configured readLimit (default 2000).
