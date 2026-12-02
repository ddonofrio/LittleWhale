---
name: Browser drag tool
source: studio/backend/core/inference/browser_agent.py:145
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Press the mouse on an element or point, move it to another, and release: to drag an item or a map. Start at ref or x and y, end at to_ref or to_x and to_y. x and y are pixels in the latest browser_screenshot, from its top-left corner; without one, CSS pixels of the visible page.

## Parameters

- ref: (string)
- x: (number)
- y: (number)
- to_ref: (string)
- to_x: (number)
- to_y: (number)
