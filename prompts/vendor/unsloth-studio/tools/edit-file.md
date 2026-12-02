---
name: Edit file tool
source: studio/backend/core/inference/tools.py:13854
kind: tool
used: Offered to the chat model when the edit_file tool is enabled; the Full access variant is used when bypass permissions is on.
---

## Sandboxed

Change a file by replacing exact strings. Prefer this over rewriting a file with python or a shell heredoc: it sends only what changes. Copy each old_string verbatim from the file, indentation included. Batch every change to one file into edits rather than calling repeatedly, since each call replays the whole conversation. Every old_string matches the file as it was BEFORE this call, not the result of earlier edits, and no two may overlap. Each must match exactly one place unless it sets replace_all; if any matches none or several, nothing is written. Paths are relative to the working directory. A successful call means the file holds what you sent, so do not read it back.

## Full access

Change a file by replacing exact strings. Prefer this over rewriting a file with python or a shell heredoc: it sends only what changes. Copy each old_string verbatim from the file, indentation included. Batch every change to one file into edits rather than calling repeatedly, since each call replays the whole conversation. Every old_string matches the file as it was BEFORE this call, not the result of earlier edits, and no two may overlap. Each must match exactly one place unless it sets replace_all; if any matches none or several, nothing is written. Paths are relative to the working directory. A successful call means the file holds what you sent, so do not read it back. The code sandbox is disabled, so an absolute path resolves as written and edits the real file there, anywhere the Unsloth Studio process can reach.

## Parameters

- path (required): File to edit, relative to the working directory.
- edits (required): One or more replacements to apply together. A single entry whose old_string is empty creates a new file.
- edits[].old_string (required): Exact text to replace, copied from the file. Empty creates a new file.
- edits[].new_string (required): Text to put in its place.
- edits[].replace_all: Replace every occurrence of this entry's old_string instead of requiring a unique match. Defaults to false.
