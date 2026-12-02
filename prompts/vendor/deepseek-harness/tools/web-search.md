---
name: web_search tool
source: packages/web/tool-web/src/search.ts:366
kind: tool
used: Tool schema sent to the model when tool-web is loaded with search enabled.
---

Search the web for current information. Returns an optional summary answer and a list of source URLs.

## Parameters

- queries: 1–{{maxQueries}} search queries; their results are merged.

## Placeholders

{{maxQueries}}: the configured searchMaxQueries (default 10).
