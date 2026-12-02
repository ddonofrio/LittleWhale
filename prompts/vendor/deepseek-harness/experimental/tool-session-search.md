---
name: session_search
source: packages/experimental/tool-session-query/src/index.ts:66, packages/experimental/tool-session-query/src/input.ts:45
kind: tool
used: Offered to the model when the tool-session-query plugin is loaded, to full-text search prior sessions.
---

Search prior sessions in the caller workspace and return the strongest matching event from each session.

## Parameters

- query: Literal full-text query over prior session history.
- session_ids: Optional session ids to include.
- created_at_from: Inclusive timezone-qualified ISO 8601 creation-time lower bound.
- created_at_to: Inclusive timezone-qualified ISO 8601 creation-time upper bound.
- parent_session_ids: Optional direct parent session ids.
- include_root_sessions: Include sessions with no parent in the parent filter.
- availability: Require at least one selected source availability. (items one of: live, persisted)
- event_seq_from: Inclusive event sequence lower bound.
- event_seq_to: Inclusive event sequence upper bound.
- event_time_from: Inclusive timezone-qualified ISO 8601 event-time lower bound.
- event_time_to: Inclusive timezone-qualified ISO 8601 event-time upper bound.
- event_types: Event types to include.
- event_surfaces: Event surfaces to include. (items one of: current, shadowed, log-only)
