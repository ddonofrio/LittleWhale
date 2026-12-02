---
name: Web search snippets footer
source: studio/backend/core/inference/tools.py:19352
kind: tool
used: Wraps web_search results: the header only when Studio fell back to Wikipedia, the footer on every search that returned snippets.
---

## Wikipedia fallback header

General web search was unavailable or returned no usable results. These are Wikipedia-only encyclopedia results, not current web coverage.

{{results}}

## Footer

{{results}}

---

IMPORTANT: These are only short snippets. To get the full page content, call web_search with the url parameter (e.g. {"url": "<URL>"}).
