---
name: Anthropic-compat text editor tool
source: studio/backend/core/inference/anthropic_compat.py:585
kind: tool
used: Used on the Anthropic-compatible endpoint when a client sends the schema-less Anthropic text_editor tool type without a description; Studio fills in this description and schema for the local model.
---

View, create, or edit files in the caller-owned filesystem.

## Parameters

- command (required): (enum: view, str_replace, create, insert; plus undo_edit for tool versions before 20250429)
- path (required): (string)
- view_range: (two integers)
- old_str: (string)
- new_str: (string)
- file_text: (string)
- insert_line: (integer)
- insert_text: (string)
