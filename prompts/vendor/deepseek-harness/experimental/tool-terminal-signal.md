---
name: terminal_signal
source: packages/experimental/tool-terminal/src/index.ts:345
kind: tool
used: Offered to the model when the tool-terminal plugin is loaded, to signal a terminal's foreground process group.
---

Send an allowed signal to the current foreground process group of a persistent terminal.

## Parameters

- sessionId: Terminal session id.
- signal: Signal to deliver. Shell-targeted SIGKILL is rejected; use terminal_close. (one of: SIGINT, SIGTERM, SIGKILL, SIGTSTP, SIGHUP)
