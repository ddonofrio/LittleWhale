---
name: Browser history tool
source: studio/backend/core/inference/browser_agent.py:287
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Search the pages the user visited in the browser panel, newest first, by words in the title or address. The user may be asked first, or may not allow it.

## Parameters

- query: Words to match; empty for the latest.
- limit: At most this many, up to 50.
