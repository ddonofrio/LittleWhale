---
name: RAG page OCR
source: studio/backend/core/rag/captioner.py:31
kind: task
used: Sent with a rendered PDF page image, as a single user message to the loaded vision model (temperature 0, thinking off), when indexing a scanned or image-only page for the knowledge base.
---

Transcribe all text on this document page exactly as it appears, in reading order, including any text inside figures, diagrams, charts, and tables (keep table rows readable). Output only the transcribed text, with no commentary or code fences. Preserve headings, lists, and line breaks. If the page has no readable text, output nothing.

## Notes

The page image (PNG data URL) follows this text in the same user message.
