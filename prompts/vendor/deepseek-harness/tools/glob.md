---
name: glob tool
source: packages/fs/tool-fs-search/src/glob.ts:322
kind: tool
used: Tool schema sent to the model when the tool-fs-search plugin is loaded.
---

Find files, not directories, whose paths match a glob pattern, including hidden and ignored files. Returns up to {{caps.maxResults}} paths in modification-time order; a larger result {{overCapDescription}} and reports where the complete list was saved.

## When sampleOverCapGlobResults is true

overCapDescription = is sampled across top-level entries

## When sampleOverCapGlobResults is false

overCapDescription = keeps the first paths

## Parameters

- pattern: Glob pattern to match file paths against (e.g. "**/*.ts", "src/**/*.test.js"). A pattern with no "/" matches the basename at any depth, so "*" and "*.ts" both search the whole tree; include a separator to anchor the depth.
- path: Directory to search in. Defaults to the session workspace; a relative path resolves against it.

## Placeholders

{{caps.maxResults}}: the configured globMaxResults (default 100).
