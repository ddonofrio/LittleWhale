---
name: Attachment wrappers
source: studio/frontend/src/features/chat/utils/pasted-text.ts:157
kind: data
used: How the chat frontend writes attached or pasted file content into the user message it sends to the model.
---

## Text file attachment

<attachment name={{name}}>
{{text}}
</attachment>

## Pasted text

<pasted_text name={{name}} bytes={{bytes}}>
{{text}}
</pasted_text>

## Converted document (PDF, HTML, DOCX, RTF, spreadsheets, slides)

[{{LABEL}}: {{name}}]
{{text}}

## File only the python tool can read

[{{name}}: only the python tool can read this file]

## Upload failed

[{{name}} could not be uploaded, so it cannot be read]

## Notes

`LABEL` is `PDF`, `HTML`, `DOCX`, `RTF` or a format label such as `XLSX`, `PPTX`, `ODS`, `ODT` (studio/frontend/src/features/chat/runtime-provider.tsx:682-1194). The last two forms come from studio/frontend/src/features/chat/runtime-provider.tsx:1323. ` bytes={{bytes}}` is omitted when the size is unknown.
