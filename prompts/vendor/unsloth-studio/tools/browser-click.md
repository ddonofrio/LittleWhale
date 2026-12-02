---
name: Browser click tool
source: studio/backend/core/inference/browser_agent.py:107
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Click an element by its ref from the latest snapshot, or click at a point (x and y) for what has no ref, such as a canvas or a map. x and y are pixels in the latest browser_screenshot, from its top-left corner; without one, CSS pixels of the visible page.

## Parameters

- ref: For example r12.
- x: (number)
- y: (number)
