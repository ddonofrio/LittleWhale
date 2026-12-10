# office

## What it does

Works with Word, Excel, and PowerPoint documents: `office_render` renders pages, slides, or worksheet areas as images the model sees; `office_convert` converts a document to another format (PDF, DOCX, ODT, TXT, XLSX, ODS, CSV, PPTX, ODP); `office_recalculate` recomputes a workbook's formulas.

## How to use it

```js
agents: [{ id: "clerk", tools: ["office_convert", "office_recalculate", "bash"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `office_render` | `input`, `pages`, `sheet`, `range`, `dpi`; the agent's model must declare `input: ["text", "image"]` | `valid`, `pages`, `invalid-arguments`, `failure`, `boundary`, `live` |
| `office_convert` | `input`, `format`, `sheet` | `valid`, `invalid-arguments`, `failure`, `boundary`, `live` |
| `office_recalculate` | `input`, `format` (`xlsx` or `ods`) | `valid`, `invalid-arguments`, `live` |

A conversion writes a temporary file and names it; the agent copies it to its destination with the shell, so give it `bash` too.

## How it works

`compile` mounts, in the agent's preset, a group (`lw-office`, isolating `officeKit`) with DeepSeek Harness's `@deepseek-ai/dsh-office-kit` (LibreOffice compiled to WebAssembly, writing to the node's folder, `office/<agent>`, kept an hour), `@deepseek-ai/dsh-tool-office`, and the family's plugin (`plugin.mjs`). `tool-office` admits its tools only after the agent loads an Office skill; the plugin registers each again under its own name (`lw_office_render`, ...) without that condition, and the surface shows them under their library ids. Rendered images go to the platform's attachment store.

The tests write their documents byte by byte (`e2e/documents.mjs`).

## What it took from which project

The kit and tools are DeepSeek Harness's (MIT); LibreOffice is MPL-2.0, through DeepSeek Harness's `libreoffice-kit`.

## Limits

- The plugin reads `tool-office`'s definitions through DeepSeek Harness's `dsh-scope` module, named by file URL; a change to how `tool-office` registers its tools would show here first.
- `boundary` comes from the kit's reading through the workspace's files: a path outside the environment is not read.
