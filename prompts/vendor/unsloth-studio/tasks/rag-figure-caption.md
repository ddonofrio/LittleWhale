---
name: RAG figure captioning
source: studio/backend/core/rag/captioner.py:19
kind: task
used: Sent with each image extracted from a document being indexed for the knowledge base, as a single user message to the loaded vision model (temperature 0, thinking off), so the figure's text and a summary become searchable.
---

Read this figure or image from a document for search indexing.
First, on a line 'TEXT:', transcribe every piece of visible text exactly as written, in reading order: the title, axis labels and units, legend and series names, EVERY box / node / arrow label, table headers and cells, equations, and footnotes. List each distinct label even if it is small.
Then, on a line 'SUMMARY:', add one or two sentences on what it shows (chart type and trend, diagram subject, table topic, or photo content).
Report only what is visible. Transcribe exactly; do not invent or guess any text, label, or number.

## Notes

The image (PNG data URL) follows this text in the same user message.
