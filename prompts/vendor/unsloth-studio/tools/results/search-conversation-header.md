---
name: Conversation recall header
source: studio/backend/core/rag/tool.py:100
kind: tool
used: Heads search_conversation results when two or more earlier turns are returned.
---

These are earlier turns of THIS conversation, quoted verbatim and listed oldest first. The turn number is each one's position in the conversation; they are not consecutive. Where two turns state different things about the same subject, the one with the HIGHER turn number was said later and supersedes the earlier one.

<chunk id="{{i}}" source="{{filename}}" turn="{{turn}}">
{{text}}
</chunk>
