---
name: office_render tool
source: packages/document/tool-office/src/index.ts:167, packages/document/tool-office/src/index.ts:91
kind: tool
used: Tool schema sent to the model after an Office activation skill (default "office") has been loaded in the Session.
---

Render document pages, slides, or worksheet areas as images you can view.

## Parameters

- input: Path to doc, docx, odt, xls, xlsx, ods, ppt, pptx, odp, or pdf; not modified.
- pages: Distinct one-based pages or slides; omit for all. Spreadsheets use sheet and range instead.
- sheet: Exact worksheet name; omit to render every visible sheet.
- range: A1 range, such as A1:H40; requires sheet. Omit for the used area.
- dpi: Resolution from 24 to 600; default 144.
