---
name: Passthrough re-prompt to act
source: studio/backend/core/inference/passthrough_healing.py:1052
kind: system
used: Appended (after replaying the model's text as an assistant turn) when an OpenAI/Anthropic-compatible passthrough request to llama-server returns prose that announces a tool call without making one.
---

You have access to the declared tools. If a tool is needed to complete the action you described, call {{tool_hint}} now using the native tool-call format with valid JSON arguments, not prose. If no tool is needed, provide the final answer directly.

## Notes

`tool_hint` is the allowed tool names, each in backticks, sorted and joined with " or ", or `an available tool`.
