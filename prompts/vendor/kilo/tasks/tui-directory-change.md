---
name: TUI working directory change note
source: packages/tui/src/component/prompt/move.tsx:15
kind: task
used: Added to the session when the user moves a TUI session to another directory or workspace; the same text is built in packages/tui/src/component/dialog-workspace-create.tsx:49.
---

<system-reminder>The user has changed the current working directory to "{{directory}}". This is still the same project but at a possibly new location; take this into account when working with any files from now on.</system-reminder>
