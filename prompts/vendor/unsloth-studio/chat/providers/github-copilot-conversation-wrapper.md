---
name: GitHub Copilot conversation wrapper
source: studio/backend/core/inference/github_copilot.py:97
kind: system
used: Sent as the single prompt through the GitHub Copilot subscription provider when the chat has more than one user/assistant turn, so earlier turns are not replayed as separate sends.
---

Continue the following conversation. Reply only to the final user message.
{{conversation_json}}

## Notes

`conversation_json` is the JSON array of `{"role", "content"}` user and assistant turns.
