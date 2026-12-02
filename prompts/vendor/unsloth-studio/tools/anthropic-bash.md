---
name: Anthropic-compat bash tool
source: studio/backend/core/inference/anthropic_compat.py:584
kind: tool
used: Used on the Anthropic-compatible endpoint when a client sends the schema-less Anthropic bash tool type without a description; Studio fills in this description and schema for the local model.
---

Run a command in the caller-owned persistent bash session, or restart it.

## Parameters

- command: (string; required unless restart is true)
- restart: (boolean)
