---
name: Grep tool
source: packages/opencode/src/tool/grep.txt
kind: tool
used: Sent as the description of the `grep` tool, built from grep.txt plus Kilo's signal-control lines (packages/opencode/src/kilocode/tool/grep-signal-controls.ts:42), with a semantic-search hint appended when indexing is available.
---

- Fast content search tool that works with any codebase size
- Searches file contents using regular expressions
- Supports full regex syntax (eg. "log.*Error", "function\s+\w+", etc.)
- Filter files by pattern with the include parameter (eg. "*.js", "*.{ts,tsx}")
- Returns file paths and line numbers with matching lines
- Use this tool when you need to find files containing specific patterns
- If you need to identify/count the number of matches within files, use the Bash tool with `rg` (ripgrep) directly. Do NOT use `grep`.
- When you are doing a deep search that may require multiple tool invocations, use the Task tool instead
- Searches file contents using regular expressions by default; use literal=true for plain-text patterns
- Use ignoreCase=true for case-insensitive matching, context=N for surrounding lines, and limit=N to bound matches (default 100)
- Context lines are explicitly labeled when requested

## When semantic search is available (appended line)

- When you are doing an open-ended search where you do not know the exact symbol name, use the `semantic_search` tool first to narrow down the search scope, then follow up with `Grep` and/or `Read`

## Parameters

- pattern: Pattern to search for in file contents (regex by default)
- path: The directory to search in. Defaults to the current working directory.
- include: File pattern to include in the search (e.g. "*.js", "*.{ts,tsx}")
- context: Number of context lines to show before and after each match (default 0)
- limit: Maximum matching lines to return (default 100)
- literal: Treat pattern as plain text instead of a regex (default false)
- ignoreCase: Match without regard to letter case (default false)
