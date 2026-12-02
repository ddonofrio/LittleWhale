---
name: Apply patch tool (Responses API translation)
source: studio/backend/routes/inference.py:43205
kind: tool
used: Sent in place of a Codex-style apply_patch custom tool when a Responses API request is translated to chat completions for a local model.
---

Edit files by passing one complete patch in the input field. Every added content line must start with +. Example:
*** Begin Patch
*** Add File: path/to/file.txt
+first line
*** End Patch

## When the client tool supplies a grammar

(the text above, followed by)

The input must match this Lark grammar:
{{grammar_definition}}

## Parameters

- input (required): A complete patch matching the tool grammar.
