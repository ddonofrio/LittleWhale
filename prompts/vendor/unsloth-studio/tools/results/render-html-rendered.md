---
name: Render HTML result
source: studio/backend/core/inference/tools.py:15267
kind: tool
used: Returned as the render_html tool result after a canvas is rendered.
---

## With a title

Rendered HTML canvas: {{title}}. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.

## Without a title

Rendered HTML canvas. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.
