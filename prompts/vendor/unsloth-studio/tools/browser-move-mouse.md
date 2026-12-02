---
name: Browser move mouse tool
source: studio/backend/core/inference/browser_agent.py:126
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Move the mouse over an element (ref) or to a point (x and y), for example to open a menu that shows on hover. x and y are pixels in the latest browser_screenshot, from its top-left corner; without one, CSS pixels of the visible page.

## Parameters

- ref: (string)
- x: (number)
- y: (number)
