---
name: session_event_trace
source: packages/experimental/tool-session-query/src/index.ts:96, packages/experimental/tool-session-query/src/input.ts:84
kind: tool
used: Offered to the model when the tool-session-query plugin is loaded, to read an event's replacements and relationships.
---

Read every direct replacement and relationship to a cited source event for one event in an authorized session.

## Parameters

- session_id: Target session id. Omit for the current session.
- seq: Target event sequence number.
