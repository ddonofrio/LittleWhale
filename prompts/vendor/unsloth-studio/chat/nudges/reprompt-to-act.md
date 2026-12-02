---
name: Re-prompt to act
source: studio/backend/core/inference/tool_call_parser.py:232
kind: system
used: Appended as a hidden user message when a tool-enabled model announces an action (e.g. "I'll search...") without calling a tool; up to 3 times per message in the local loops, once after tools ran in the hosted loop.
---

You have access to enabled tools. If a tool is needed to satisfy the user's request or complete the action you described, call {{tool_hint}} now. If no tool is needed, provide the final answer and follow the user's requested format.

## Notes

`tool_hint` is the enabled tool names joined with " or ", or `an available tool`.
