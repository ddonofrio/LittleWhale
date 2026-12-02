---
name: cmd multi-line refused
source: studio/backend/core/inference/tools.py:24930
kind: tool
used: Returned when a multi-line command is sent to a Windows Terminal that runs cmd.
---

Execution error: the Terminal runs cmd, which runs only the first line of a multi-line command. Send one line per call and chain dependent commands with &&.
