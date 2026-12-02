---
name: OpenAI Codex continue prompt
source: studio/backend/core/inference/openai_codex_client.py:735
kind: system
used: Appended as a user message when a cut-off reply is resumed through the OpenAI Codex provider, which has no assistant prefill.
---

Your previous reply was cut off. Continue it from exactly where it stopped, without repeating anything already written.
