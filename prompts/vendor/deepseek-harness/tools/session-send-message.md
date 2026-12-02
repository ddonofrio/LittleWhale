---
name: session_send_message tool
source: packages/session/tool-session-control/src/index.ts:69
kind: tool
used: Registered by the tool-session-control plugin so the model can send a message to another independent session.
---

Send a message to an independent session. Use this tool only when the user explicitly asks you to send a message to another session.

## Parameters

- session_id: The target session ID.
- message: Nonblank message to deliver.
