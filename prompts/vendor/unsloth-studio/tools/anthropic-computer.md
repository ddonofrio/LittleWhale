---
name: Anthropic-compat computer tool
source: studio/backend/core/inference/anthropic_compat.py:586
kind: tool
used: Used on the Anthropic-compatible endpoint when a client sends the schema-less Anthropic computer tool type without a description; Studio fills in this description and schema for the local model.
---

Interact with the caller-owned computer using an action and its parameters.

## Parameters

- action (required): (string)
- coordinate: (two integers)
- text: (string)
- duration: (number)
- scroll_direction: (string)
- scroll_amount: (integer)
- start_coordinate: (two integers)
- key: (string)
