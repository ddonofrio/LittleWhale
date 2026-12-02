---
name: Compaction checkpoint framing
source: packages/compaction/compaction-basic/src/summarizer.ts:186, packages/compaction/compaction-basic/src/summarizer.ts:73
kind: context
used: Becomes the synthesized user message that replaces a compacted region of the conversation, wrapping the summary the compaction call produced.
---

This is an automatically generated checkpoint condensing an earlier span of the conversation to free up context. Treat the captured context as established background and build on it without restating it. Continue the task directly from the messages that follow, without acknowledging this checkpoint.

<compacted-summary>{{summary}}</compacted-summary>

## Placeholders

{{summary}}: the text blocks returned by the compaction summary call, sent as separate blocks between the opening and closing tags.
