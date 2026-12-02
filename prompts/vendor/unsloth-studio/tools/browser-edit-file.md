---
name: Browser edit file tool
source: studio/backend/core/inference/browser_agent.py:350
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Change the HTML, React, Markdown, code or text file shown in the browser panel: replace old_text, copied exactly from browser_read_file without the line numbers, with new_text, or give content to rewrite the whole file. The preview reloads with the change, and Back in the panel shows the version before it. PDFs, documents and images can't be edited here. For files in the panel, not edit_file, which works on the code sandbox's files.

## Parameters

- old_text: Text to replace; it must appear once, unless replace_all.
- new_text: (string)
- replace_all: (boolean)
- content: The whole new file, instead of old_text and new_text.
