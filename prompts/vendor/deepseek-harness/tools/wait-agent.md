---
name: wait_agent tool
source: packages/subagent/tool-subagent-control/src/wait-agent.ts:90
kind: tool
used: Registered by the tool-subagent-control plugin so an agent can block until new input (agent messages, completion notices, user steering) arrives.
---

Wait for input at your next step, including agent messages, completion notifications, and user steering. Returns immediately if new input is pending. `timedOut: false` means new input is pending. Pending input is delivered to the model after code execution finishes.

## Parameters

- timeout_ms: Wait duration in milliseconds, from 10000 through 3600000. Defaults to 30000.
