---
name: Attachment too long note
source: studio/backend/core/inference/context_window.py:1085
kind: system
used: Replaces or follows the body of an attached file in a user message when the context fit cuts attachments that are too long for the window and a sandbox copy exists.
---

## Excerpt kept

[{{name}} is too long for the context window: only its first {{kept_lines}} of {{total}} lines are above. The whole file is at path = {{path}} in the python tool's working directory, so read the part you need with python instead of answering from this excerpt.]

## Nothing kept

[{{name}} ({{total}} lines) is too long for the context window to show. The whole file is at path = {{path}} in the python tool's working directory, so read the part you need with python.]
