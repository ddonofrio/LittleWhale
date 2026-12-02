---
name: Sandbox attachment notes
source: studio/frontend/src/features/chat/sandbox-attachments.ts:86
kind: system
used: Prepended by the chat frontend to an attachment's text in the user message when a copy of the file is placed in the python tool's working directory.
---

## File with inline text

[{{name}}: its text is below, so answer from it. For calculations, the python tool has the file at path = {{path_json}}; {{reader}}]

## Tool-only file (no inline text)

[{{name}} is saved at {{path}} in the python tool's working directory; open it with {{reader}}, where path = {{path_json}}]

## Notes

- `path` is `.unsloth_attachments/{{12 hex}}/{{file name}}`; `path_json` is the same path as a JSON string.
- `reader` is a Python call chosen by extension, e.g. `pandas.read_csv(path)` for .csv, `fitz.open(path)` for .pdf, `sqlite3.connect(path)` for .sqlite; when no reader is known, the `; {{reader}}` part (and `; open it with ..., where path = ...`) is omitted.
