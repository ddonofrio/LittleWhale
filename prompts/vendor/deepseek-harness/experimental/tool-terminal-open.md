---
name: terminal_open
source: packages/experimental/tool-terminal/src/index.ts:171
kind: tool
used: Offered to the model when the tool-terminal plugin is loaded, to create a persistent terminal session.
---

Create a persistent, owner-isolated terminal session from a registered backend type. Use this for shell or REPL state that must survive across tool calls.

## Parameters

- type: Registered terminal backend type, usually "shell".
- name: Optional owner-local display name such as "main" or "gdb".
- cwd: Initial working directory, relative to the Session current directory when not absolute.
