---
name: grep tool
source: packages/fs/tool-fs-search/src/grep.ts:287
kind: tool
used: Tool schema sent to the model when the tool-fs-search plugin is loaded.
---

Search file contents with a ripgrep regular expression. Returns matching lines with line numbers, grouped by file. Returns up to {{caps.maxMatches}} matches; a larger result reports where the complete match list was saved.

## Parameters

- pattern: Regular expression to search for (ripgrep syntax).
- path: File or directory to search. Defaults to the session workspace; a relative path resolves against it.
- include: One glob filter for which files to search (e.g. "*.ts", "*.{js,jsx}"). Not a list; negation is not supported.

## Placeholders

{{caps.maxMatches}}: the configured grepMaxMatches (default 250).
