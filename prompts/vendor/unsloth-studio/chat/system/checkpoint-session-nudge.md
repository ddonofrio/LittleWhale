---
name: Checkpoint session nudge
source: studio/backend/routes/inference.py:6782
kind: system
used: Appended after the compacted session nudge (separated by a space) when the checkpoint context policy can reset the conversation epoch for this request.
---

If a carried_forward block appears in this system prompt, the conversation was reset to free space: everything before that block is gone from your context and only the block was kept. It is a lossy record of the user's earlier instructions, not the conversation itself. Earlier turns are retrieved for you automatically on the turn the reset happens; on every later turn you must call search_conversation yourself to see them.
