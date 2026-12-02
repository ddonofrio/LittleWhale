---
name: Attached image note for image tools
source: studio/backend/core/inference/mcp_image.py:223
kind: system
used: Appended to the latest user message when the user attached an image that the model cannot see but an image-taking tool (MCP or media tool) can receive by reference.
---

[The user attached an image to this message. You cannot see it. To use it, call {{tool_name}} with {"{{field}}": "attached_image"}.]

## Notes

Several targets are joined with " or " (`{{tool_name}} with {...} or {{tool_name}} with {...}`).
