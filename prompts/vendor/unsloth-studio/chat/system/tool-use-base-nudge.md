---
name: Tool use base nudge
source: studio/backend/routes/inference.py:6040
kind: system
used: Opens the tool guidance appended to the system prompt whenever web search, code, render_html or similar tools are enabled; the selected tips follow it, joined by single spaces.
---

Tools are available when they materially improve the answer. Use an enabled tool for current facts, calculations, code execution, or canvases when it materially helps; otherwise answer normally and follow the user's requested format.

## Notes

The full nudge is `{{base_nudge}} {{tips}}`, where the tips are, in order and only when applicable: web search tip (compact for models under 9B, expanded otherwise), image search tip, code execution tip, Full access tip, project folder tip, render_html tip, Deep Research tip, Agent Skills tip, memory tip. With only Deep Research, skills or memory enabled, the base sentence is omitted and the tips are joined alone. The nudge is appended to the system prompt after a blank line, followed by the RAG and compaction nudges when they apply.
