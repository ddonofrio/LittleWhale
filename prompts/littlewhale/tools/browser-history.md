---
name: browser_history tool
source: engine/tools/browser/texts.mjs; Unsloth Studio's description (prompts/vendor/unsloth-studio/tools/browser-history.md) with the pages the user visited in the browser panel named as the pages this browser opened
kind: tool
used: Sent as the description of the `browser_history` tool.
---

Search the pages this browser opened, newest first, by words in the title or address. The user may be asked first, or may not allow it.

## Parameters

- query: Words to match; empty for the latest.
- limit: At most this many, up to 50.
