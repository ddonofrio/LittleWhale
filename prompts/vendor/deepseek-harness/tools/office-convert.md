---
name: office_convert tool
source: packages/document/tool-office/src/index.ts:195, packages/document/tool-office/src/index.ts:105
kind: tool
used: Tool schema sent to the model after an Office activation skill (default "office") has been loaded in the Session.
---

Convert a document to another format. Return a temporary file to copy to its destination with the shell.

## Parameters

- input: Path to doc, docx, odt, xls, xlsx, ods, ppt, pptx, or odp; not modified.
- format: Word: pdf, docx, odt, txt. Excel: pdf, xlsx, ods, csv. PowerPoint: pdf, pptx, odp. (one of: pdf, docx, odt, txt, xlsx, ods, csv, pptx, odp)
- sheet: Exact worksheet name for CSV only; required when the workbook has several sheets.
