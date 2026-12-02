---
name: Search conversation tool
source: studio/backend/core/inference/tools.py:13986
kind: tool
used: Offered once the thread has a conversation archive (turns evicted by compaction); offered alone after a checkpoint reset when tools are off.
---

Search earlier turns of THIS conversation that were removed from your context when it grew too long. Use it whenever the user refers to something discussed earlier that you cannot see, instead of saying you have no record of it.

## Parameters

- query (required): Natural-language search query.
- top_k: Max earlier turns to return.
