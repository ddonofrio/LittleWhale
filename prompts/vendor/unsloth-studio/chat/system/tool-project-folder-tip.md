---
name: Project folder tip
source: studio/backend/routes/inference.py:6105
kind: system
used: Added to the tool nudge when the chat belongs to a project whose tools run in the user's chosen folder and the terminal or python tool is enabled.
---

This chat belongs to a project, and the current working directory is the folder the user chose for it, so "my project" and "my files" mean the files there. When asked about the project or its files, list and read them with the {{reader}} first{{web}}. Read them rather than asking the user to upload or paste them, and if a read fails or is denied, say what failed instead of saying you have no access. Use relative paths.

## Notes

- `reader` is `terminal tool`, `python tool`, or `terminal or python tool`, depending on which are enabled.
- `web` is `; web_search cannot see them` when web_search is enabled, otherwise empty.
