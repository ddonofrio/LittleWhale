---
name: DeepSeek native web search request
source: packages/web/web-search-deepseek/src/provider.ts:234
kind: task
used: Sent as the only user message of a standalone Anthropic-compatible `/messages` call (with the native `web_search` tool and thinking disabled) when the web-search-deepseek provider runs a `web_search`.
---

Perform a web search for the query: {{request.query}}

## Placeholders

{{request.query}}: the search query the model passed to the web search tool.
