---
name: Code Mode execute tool
source: packages/opencode/src/tool/code-mode.ts:16
kind: tool
used: Sent as the description of the `execute` tool when experimental Code Mode is on and MCP tools are visible; the catalog instructions from packages/codemode/src/tool-runtime.ts are appended.
---

Run a confined orchestration script with access to connected MCP tools.

## Appended catalog instructions (packages/codemode/src/tool-runtime.ts:553)

The appended text is the following lines joined with newlines. Kilo hides the tool when no MCP tools are visible, so the "no tools" branch is not normally sent.

### Intro, when every tool fits in the catalog budget (COMPLETE)

This is a restricted JavaScript language for calling tools, not a general-purpose runtime. Inside the confined interpreter, `tools` contains the Code Mode tools listed below and internal runtime tools; surrounding agent tools are not available.
Do not infer or normalize tool names; use only exact signatures shown below or returned by search.

### Intro, when only part of the catalog fits (PARTIAL)

This is a restricted JavaScript language for calling tools, not a general-purpose runtime. Inside the confined interpreter, `tools` contains the Code Mode tools listed or searchable below and internal runtime tools; surrounding agent tools are not available.
Do not infer or normalize tool names; use only exact signatures shown below or returned by search.

### Intro, when there are no tools

This is a restricted JavaScript language for calling tools, not a general-purpose runtime.

### Workflow (COMPLETE)

## Workflow

1. Pick a tool from the list under `## Available tools` - each line is the exact call signature; use it as-is rather than guessing segments.
2. Call it using the exact signature shown: `const result = await tools.<namespace>.<tool>(input)`; bracket notation and quotes are part of the path.
3. Return only the fields you need from structured results; narrow unknown results before reading fields, and avoid returning large raw payloads.

### Workflow (PARTIAL)

## Workflow

1. If needed, discover tools: `return await tools.$codemode.search({ query: "<intent + key nouns>" })`.
2. In the next execution, copy a returned path exactly, call it, and return only the needed fields.

### Rules (omitted when there are no tools)

## Rules

- Only Code Mode tools listed here and internal runtime tools are available; surrounding agent tools are not implicitly exposed.
- Filter, aggregate, and transform collections in code - never return them raw or call a tool per item across messages.
- A result typed `Promise<unknown>` may be structured data or text. Before reading fields, check that it is a non-null object and not an array; otherwise handle the returned text or primitive directly.
- Run independent calls in parallel: `await Promise.all(items.map((item) => tools.<namespace>.<tool>(item)))`, or use `tools.<namespace>["tool-name"](item)` when the listed signature uses bracket notation.
- `Object.keys(tools)` lists namespaces; `Object.keys(tools.<namespace>)` lists its tools; `for...in` works on both.

In the PARTIAL case the first rule reads:

- Only Code Mode tools listed here or returned by `tools.$codemode.search` and internal runtime tools are available; surrounding agent tools are not implicitly exposed.

and two rules are added at the end:

- Browse one namespace: `await tools.$codemode.search({ query: "", namespace: "<name>" })`.
- If search returns `next`, repeat the same search with `offset: next.offset`.

### Language

## Language

Use common JavaScript data operations, functions, control flow, selected standard-library methods, and awaited tool calls. Built-ins include Date, RegExp, Map, Set, URL, URLSearchParams, and URI encoding helpers.
Modules/imports, classes, generators, timers, fetch, eval, prototype access, unlisted methods, and promise chaining are unavailable. Use Code Mode tools for external operations. Use await with try/catch.
Dates and URLs serialize to strings at data boundaries; Map/Set/RegExp/URLSearchParams serialize to `{}`.

### Available tools

## Available tools (COMPLETE list - every tool is shown below with its full call signature)

or, for a PARTIAL catalog:

## Available tools (PARTIAL - {{totalShown}} of {{described.length}} shown; find the rest with tools.$codemode.search)

followed by one line per MCP server namespace, `- {{namespace}} ({{label}})`, where the label is `{{count}}`, `{{count}}, none shown`, or `{{count}}, {{picked.size}} shown` and `{{count}}` is `N tool` or `N tools`, each followed by `  - {{signature}} // {{description}}` lines for the shown tools. A PARTIAL catalog ends with:

Search returns complete callable signatures:
- {{searchDescription.signature}}

The search tool itself is described as "Search available Code Mode tools". With no tools the section is:

## Available tools

No tools are currently available.

## Parameters

- code: Script body executed by the confined interpreter.
