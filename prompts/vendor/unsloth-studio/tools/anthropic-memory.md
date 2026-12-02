---
name: Anthropic-compat memory tool
source: studio/backend/core/inference/anthropic_compat.py:587
kind: tool
used: Used on the Anthropic-compatible endpoint when a client sends the schema-less Anthropic memory tool type without a description; Studio fills in this description and schema for the local model.
---

Store and retrieve files in the caller-owned persistent memory directory.

## Parameters

- command (required): (enum: view, create, str_replace, insert, delete, rename)
- path: (string)
- view_range: (two integers)
- file_text: (string)
- old_str: (string)
- new_str: (string)
- insert_line: (integer)
- insert_text: (string)
- old_path: (string)
- new_path: (string)
