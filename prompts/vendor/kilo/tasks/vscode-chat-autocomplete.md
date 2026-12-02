---
name: VS Code chat input autocomplete (FIM prefix)
source: packages/kilo-vscode/src/services/autocomplete/chat-autocomplete/chat-autocomplete-utils.ts:23
kind: task
used: Sent as the FIM prompt, with an empty suffix, to the autocomplete model to suggest a completion of the text the user is typing in the VS Code chat input.
---

## Editors with visible code exist

Parts are joined by newlines; one `// File:` header per editor, followed by each visible range's content.

// Code visible in editor:

// File: {{fileName}} ({{editor.languageId}})
{{range.content}}

// User's message:
{{userText}}

## No visible editors

// User's message:
{{userText}}
