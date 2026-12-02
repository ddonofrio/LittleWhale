---
name: interrupt_agent tool
source: packages/subagent/tool-subagent-control/src/index.ts:125
kind: tool
used: Registered by the tool-subagent-control plugin unless its interrupt config is false, so an agent can ask a descendant subagent to stop.
---

Ask a subagent to stop its current work. This call returns without waiting for it to stop. You can continue a local subagent's conversation later with send_message. External executions stop permanently and cannot receive follow-ups. Subagents it started will keep running.

## Parameters

- agent: The name of an agent created under you: your direct child or a deeper descendant.
