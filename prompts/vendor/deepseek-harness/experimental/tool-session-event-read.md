---
name: session_event_read
source: packages/experimental/tool-session-query/src/index.ts:109, packages/experimental/tool-session-query/src/input.ts:84
kind: tool
used: Offered to the model when the tool-session-query plugin is loaded, to read one full session event.
---

Read one full unabridged event and optional neighboring raw-event summaries from an authorized session.

## Parameters

- session_id: Target session id. Omit for the current session.
- seq: Target event sequence number.
- before: Number of preceding raw events to summarize. Omit for none.
- after: Number of following raw events to summarize. Omit for none.
