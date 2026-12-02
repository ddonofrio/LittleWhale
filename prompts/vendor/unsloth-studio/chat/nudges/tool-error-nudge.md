---
name: Tool error nudge
source: studio/backend/core/inference/tool_call_parser.py:127
kind: system
used: Appended to a tool result that reads as an error (starts with "Error:", "Search failed", "Blocked:", "Exit code" and similar) before it is returned to the model.
---



The tool call encountered an issue. Please try a different approach or rephrase your request.

## Notes

The text begins with two newlines, separating it from the tool's error output.
