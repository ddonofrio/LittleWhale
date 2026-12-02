---
name: VS Code inline autocomplete (FIM prefix)
source: packages/kilo-vscode/src/services/autocomplete/continuedev/core/autocomplete/templating/AutocompleteTemplate.ts:33
kind: task
used: Sent as the FIM prompt (with the pruned suffix as suffix) to the autocomplete model when VS Code requests an inline code completion; this layout comes from the third-party Continue code (Apache-2.0) vendored in the extension.
---

The prefix is built by `codestralTemplate.compilePrefixSuffix` (called from packages/kilo-vscode/src/services/autocomplete/classic-auto-complete/FillInTheMiddle.ts:37) only when a suffix exists; otherwise the raw pruned prefix is sent. The gateway forwards it as `prompt` and the suffix as `suffix` to a completions endpoint (packages/kilo-gateway/src/server/fim.ts:54).

## Context snippets exist

Each snippet is rendered as `+++++ {{getFileName(relativePaths[i])}} \n{{snippet.content}}`, joined by blank lines.

{{otherFiles}}

+++++ {{getFileName(relativePaths[relativePaths.length - 1])}}
{{prefix}}

## No snippets, prefix and suffix both blank

+++++ {{getLastNUriRelativePathParts(workspaceUris, filepath, 2)}}
{{prefix}}

## No snippets otherwise

{{prefix}}

## Stop sequences

[PREFIX]
[SUFFIX]
\n+++++ 
