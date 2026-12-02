---
name: Agent and session message prefix
source: packages/subagent/subagent/src/continuation-messages.ts:71, packages/session/tool-session-control/src/index.ts:123
kind: agent
used: Prepended as a text block to every message one agent delivers to another: a subagent's initial task, `send_message` between agents in a subagent tree, and `session_send_message` between sessions.
---

## Between agents in a subagent tree (initial task and send_message)

Agent {{senderName}} sent a message: {{content}}

## Between sessions (session_send_message)

Session {{caller.id}} sent a message: {{args.message}}

## Placeholders

{{senderName}}: the sender's model-facing name in its subagent tree.
{{content}}: the message blocks the sender supplied (for a new child, its task prompt), as separate content blocks after the prefix block.
{{caller.id}}: the sending session's id.
{{args.message}}: the message text, sent as a separate text block after the prefix block.
