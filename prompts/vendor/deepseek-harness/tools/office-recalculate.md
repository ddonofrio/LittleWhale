---
name: office_recalculate tool
source: packages/document/tool-office/src/index.ts:210, packages/document/tool-office/src/index.ts:114
kind: tool
used: Tool schema sent to the model after an Office activation skill (default "office") has been loaded in the Session.
---

Recalculate spreadsheet formulas. Return a temporary workbook to copy to its destination with the shell.

## Parameters

- input: Path to an xls, xlsx, or ods workbook; not modified.
- format: Output workbook format. (one of: xlsx, ods)
