---
name: Session history query guidance (tool:session-query)
source: packages/experimental/tool-session-query/src/index.ts:51, packages/experimental/tool-session-query/src/index.ts:59
kind: system-section
used: Added to the system prompt when the tool-session-query plugin registers its session-history tools.
---

Use session_search to find relevant work from prior sessions, or session_event_search to search earlier events in one session. Search results are cursor-free and workspace-scoped. Follow a useful hit with session_trace, session_event_trace, or session_event_read when you need lineage, relationships, or exact data.

## Retirement notice (sent when the plugin is removed mid-session)

The session-query tool is no longer available. Its guidance no longer applies.
