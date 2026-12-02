---
name: Coding-pair coordination directory
source: packages/subagent/tool-subagent/src/pair-of-coders.ts:121, packages/subagent/tool-subagent/src/pair-of-coders.ts:53
kind: context
used: Registered as runtime context `coding-pair-coordination` (order SUBAGENT_DELEGATION, 120) in the coding-pair preset; tells both lead and coder where to keep detailed coordination notes.
---

Coding-pair coordination directory: `{{directory}}`. Use separate files there for detailed findings and handoff notes, then send the exact path to your partner. Use send_message for brief updates. Do not overwrite your partner's file. The lead removes this session directory after integrating the notes and before the final response.

## Without an agent

The context renders empty text.

## Placeholders

{{directory}}: `.agents/pair/session-<URI-encoded root agent id>`.
