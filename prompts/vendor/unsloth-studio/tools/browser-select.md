---
name: Browser select tool
source: studio/backend/core/inference/browser_agent.py:210
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Choose an option in a dropdown, or set a checkbox or radio button, by ref. value is the option text, or "true"/"false" for a checkbox or radio button, whose own ref is the one to pass.

## Parameters

- ref (required): (string)
- value (required): (string)
