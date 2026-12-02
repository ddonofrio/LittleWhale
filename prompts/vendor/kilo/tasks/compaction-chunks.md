---
name: Chunked compaction
source: packages/opencode/src/kilocode/session/compaction-chunks.ts:260
kind: task
used: Prompts Kilo sends when the history is too large to compact in one request, so it summarizes chunks separately and then merges the partial summaries.
---

## Per-chunk instruction

Summarize conversation chunk {{input.chunk.index + 1}} of {{input.total}}.
Only summarize facts present in this chunk.
Preserve concrete file paths, commands, errors, decisions, and unresolved tasks.
Use terse Markdown bullets. Do not mention chunking or compaction.

## Oversized chunk sent as a transcript (compaction-chunks.ts:370)

The following compacted transcript represents an oversized conversation chunk.
Summarize only facts present in the transcript.
<conversation>
{{transcript({ messages: input.chunk.messages })}}
</conversation>

Each message in the transcript is rendered as `<message index="{{index + 1}}" role="{{msg.info.role}}">` ... `</message>`; truncated values end with `[{{label}} truncated for compaction: omitted {{cut}} chars]`.

## Merge step (compaction-chunks.ts:269)

The partial summaries become the context of the normal compaction request (see tasks/compaction-request.md), one block per chunk:

<partial-summary index="{{index + 1}}">
{{summary}}
</partial-summary>

## Replayed request too large after compaction (compaction-chunks.ts:141)

The original replayed request was too large to send after compaction.

Use this compacted representation of that request instead:

{{result.output}}
