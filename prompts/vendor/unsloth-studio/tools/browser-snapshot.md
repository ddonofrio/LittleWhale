---
name: Browser snapshot tool
source: studio/backend/core/inference/browser_agent.py:62
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Read the current page again: its text and interactive elements with refs. Use it when the page changed by itself, or with full_page to read past the visible part.

## Parameters

- full_page: Whole page instead of only what is on screen.
- ref: Only this element and what is inside it.
