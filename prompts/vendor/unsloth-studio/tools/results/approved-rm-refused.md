---
name: Approved rm refused
source: studio/backend/core/inference/tools.py:308
kind: tool
used: Returned when an approved terminal command uses rm in a form approval does not cover.
---

Blocked command(s) for safety: rm. Approval allows only one plain rm naming each file, e.g. rm notes.txt old.log. Recursive deletion (-r, -R, -rf, --recursive) is never allowed, nor are globs, pipes, xargs, chained commands or $ expansion.
