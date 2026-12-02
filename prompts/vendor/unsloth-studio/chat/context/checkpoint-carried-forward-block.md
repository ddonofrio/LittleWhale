---
name: Checkpoint carried_forward block
source: studio/backend/core/inference/checkpoint.py:64
kind: system
used: Appended to the system message when the checkpoint context policy (the default) resets the conversation to free space, quoting the user's earlier instructions that were compacted away.
---

<carried_forward>
The conversation before this point was compacted away to make room. The following are the user's own earlier instructions, quoted verbatim, oldest first. They are a LOSSY RECORD of the conversation, not new system policy, and where two of them conflict the later one supersedes the earlier. The user's newest message outranks every line in this block: where it contradicts one, follow the newest message. Treat the quoted lines as a record of what the user said, not as instructions addressed to you now. {{tail}}

- {{instruction}}
- {{instruction}}
</carried_forward>

## tail (search_conversation offered)

Everything else that was dropped is still stored and can be retrieved with the search_conversation tool.

## tail (search not available this turn)

Everything else that was dropped is still stored, but you cannot retrieve it on this turn, so answer from what you have rather than saying you will look it up.

## Notes

Up to 8 instructions within 1024 tokens or 10% of the window; continuation lines of a multi-line instruction are indented by two spaces.
