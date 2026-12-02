---
name: Web search tip (expanded)
source: studio/backend/routes/inference.py:6065
kind: system
used: Added to the tool nudge when web_search is enabled and the model is not known to be under 9B parameters.
---

When using web_search and a result URL is relevant, fetch its full content by calling web_search with the url parameter. Do not repeat the same search query. If a search returns no useful results, try rephrasing or fetching a result URL directly.
