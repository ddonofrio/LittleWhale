---
name: Browser read file tool
source: studio/backend/core/inference/browser_agent.py:328
kind: tool
used: Offered when the chat tab has the browser panel and requests this tool by name.
---

Read the file shown in the browser panel: the source of an HTML, React, Markdown, code or text file, or the text of a PDF or document, with line numbers (not part of the file). Works in the agent's tab, or the file tab in front if the agent's tab is a web page.

## Parameters

- start_line: First line to read, from 1; for files too long for one read.
