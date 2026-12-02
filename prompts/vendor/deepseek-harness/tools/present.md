---
name: present tool
source: packages/deliverables/tool-present/src/index.ts:38
kind: tool
used: Tool schema sent to the model when the tool-present plugin is loaded, to declare files as final deliverables.
---

Declare existing files as final deliverables for the user. Hosts may show presented files only after your turn ends, so call it once the files are final. If the user needs to review files earlier, such as before a tool call that waits for their answer, link them in your message instead. Use it when the user needs a separate file, especially Office documents, spreadsheets, and slide decks; prefer your final response when that suffices. The user opens the current files; their contents are not copied.

## Parameters

- files: Usually the 1-2 most important deliverables; at most 4 per call.
  - path: Path of an existing regular file. Relative paths use the Session working directory.
  - description: Brief description for the user.
