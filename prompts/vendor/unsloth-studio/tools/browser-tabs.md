---
name: Browser tabs tool
source: studio/backend/core/inference/browser_agent.py:305
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

List the tabs open in the browser panel, web pages and files alike (an HTML page or React component made in this chat, a PDF, an image, code, text), or switch to one by its number. The other browser tools then work in that tab: on an HTML or React file they read and click its preview as on any page, and browser_read_file and browser_edit_file read and change the file itself.

## Parameters

- tab: The number of the tab to switch to; leave out to only list.
