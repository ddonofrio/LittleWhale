---
name: session_trace
source: packages/experimental/tool-session-query/src/index.ts:86, packages/experimental/tool-session-query/src/input.ts:84
kind: tool
used: Offered to the model when the tool-session-query plugin is loaded, to read a session's lineage.
---

Read the authorized session lineage around one session, including complete visible ancestor and descendant relationships.

## Parameters

- session_id: Target session id. Omit for the current session.
