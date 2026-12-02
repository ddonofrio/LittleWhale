---
name: Browser scroll tool
source: studio/backend/core/inference/browser_agent.py:227
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Scroll the page up or down by about a screen, or bring an element (ref) into view. Returns what is then on screen.

## Parameters

- direction: (enum: down, up)
- ref: (string)
