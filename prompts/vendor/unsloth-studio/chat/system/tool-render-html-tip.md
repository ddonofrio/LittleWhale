---
name: Canvas (render_html) tip
source: studio/backend/routes/inference.py:6142
kind: system
used: Added to the tool nudge when the render_html tool is enabled.
---

For HTML, CSS, or JavaScript canvas requests, call render_html once when it is available with one complete self-contained HTML document in the code argument. After render_html succeeds, do not call it again in the same response unless the user asks for changes. Future user requests for new canvases may call render_html once.
