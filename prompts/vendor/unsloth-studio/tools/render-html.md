---
name: Render HTML tool
source: studio/backend/core/inference/tools.py:13931
kind: tool
used: Offered to the chat model when the HTML canvas (render_html) tool is enabled.
---

Render a self-contained HTML/CSS/JavaScript canvas for the user. Call this at most once per assistant response unless the user explicitly asks for changes in that response. Future user requests for new canvases may call render_html once. Put the entire document in code, including any CSS in <style> tags and JavaScript in <script> tags.

## Parameters

- code (required): A complete self-contained HTML document.
- title: Short display title for the canvas.
