---
name: Terminal sessions guidance (tool:pty)
source: packages/experimental/tool-terminal/src/index.ts:164
kind: system-section
used: Added to the system prompt when the tool-terminal plugin registers the persistent terminal tools.
---

Use a terminal session only when work needs persistent terminal state or interactive stdin; prefer shell/read/write/edit for bounded one-shot operations. Track every terminal session id and close sessions that no longer matter. An inferred_idle or timeout result does not prove the foreground command exited.

## Retirement notice (sent when the plugin is removed mid-session)

The pty tool is no longer available. Its guidance no longer applies.
