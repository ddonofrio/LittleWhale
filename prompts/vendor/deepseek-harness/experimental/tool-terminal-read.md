---
name: terminal_read
source: packages/experimental/tool-terminal/src/index.ts:312
kind: tool
used: Offered to the model when the tool-terminal plugin is loaded, to read retained terminal output.
---

Read a bounded page of retained output from a persistent terminal without sending input.

## Parameters

- sessionId: Terminal session id.
- offset: Newest-relative line offset (default 0).
- count: Requested line count (default 500; backend caps apply).
