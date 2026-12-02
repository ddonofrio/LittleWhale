---
name: session_event_search
source: packages/experimental/tool-session-query/src/index.ts:76, packages/experimental/tool-session-query/src/input.ts:69
kind: tool
used: Offered to the model when the tool-session-query plugin is loaded, to full-text search events in one session.
---

Search prior events in one authorized session; the current session excludes the step performing this call.

## Parameters

- session_id: Target session id. Omit for the current session.
- query: Literal full-text query over the target session.
- seq_from: Inclusive event sequence lower bound.
- seq_to: Inclusive event sequence upper bound.
- time_from: Inclusive timezone-qualified ISO 8601 event-time lower bound.
- time_to: Inclusive timezone-qualified ISO 8601 event-time upper bound.
- event_types: Event types to include.
- surfaces: Event surfaces to include. (items one of: current, shadowed, log-only)
