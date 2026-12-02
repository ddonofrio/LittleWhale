---
name: Cut thought recovery note
source: studio/backend/core/inference/cut_thought.py:138
kind: system
used: When a GGUF reply was cut off while thinking and the conversation is compacted to recover, this note is added to the system prompt for the request or sent as the first user turn after the reset.
---

## Neither search nor transcript available

The previous model stopped thinking before it answered. Continue the work and answer the user's request.

## Otherwise

The previous model stopped thinking, so {{where}} and continue work.

## Notes

`where` is one or both of `re-check via search_conversation` and `read the transcript at {{transcript_path}}`, joined with " or ".
