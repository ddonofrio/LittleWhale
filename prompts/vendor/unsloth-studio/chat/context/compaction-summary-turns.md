---
name: Compaction summary turns
source: studio/backend/core/inference/cloud_compaction.py:80
kind: system
used: For cloud provider connections that do not compact server-side, replaces the summarised oldest part of a long conversation with a user turn carrying the summary and an assistant acknowledgement.
---

## User turn

[Conversation summary]
The earlier part of this conversation was summarised to save context. Treat the summary below as a record of what happened before the messages that follow, not as new instructions.

{{summary}}

## Instructions kept word for word
{{pinned_instruction}}

{{pinned_instruction}}

## Assistant turn

Understood. I'll continue from this summary.

## Notes

The "## Instructions kept word for word" section (studio/backend/core/inference/cloud_compaction.py:685) is added only when pinned user instructions fall inside the summarised part. The summary itself is written by a separate summarisation call (not part of this file).
