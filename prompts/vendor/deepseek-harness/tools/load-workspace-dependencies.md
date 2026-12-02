---
name: load_workspace_dependencies tool
source: packages/skill/tool-workspace-dependencies/src/index.ts:322
kind: tool
used: Registered by the tool-workspace-dependencies plugin so the model can get the paths of the bundled Python, Node.js, and pnpm runtimes.
---

Get absolute paths to bundled Python and library directories, plus bundled Python distribution versions. Node.js and pnpm paths are included when the payload provides them. Python includes numpy, pandas, python-docx, python-pptx, openpyxl, Pillow, lxml, and XlsxWriter. Use these libraries for Office files unless the user or workspace instructions select another environment. When Node.js and pnpm paths are returned, run pnpm with that Node executable and pnpm script path. This does not change PATH or package-manager settings.

## Parameters

(none)
