---
name: TUI editor context note
source: packages/tui/src/component/prompt/index.tsx:146
kind: task
used: Added to the user prompt in the TUI when a connected editor reports the user's open file or selection.
---

## File opened, no selection

<system-reminder>Note: The user opened the file "{{selection.filePath}}". This may or may not be relevant to the current task.</system-reminder>

## One or more selections

Each range renders as below (the `Selection N: ` prefix appears only with several ranges); ranges are joined by newlines.

<system-reminder>Note: The user selected Selection {{index + 1}}: {{getEditorRangeLabel(range)}} from "{{selection.filePath}}". ```{{range.text}}```

 This may or may not be relevant to the current task.</system-reminder>
