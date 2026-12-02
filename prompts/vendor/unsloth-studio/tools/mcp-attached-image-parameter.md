---
name: MCP attached-image parameter
source: studio/backend/core/inference/mcp_image.py:271
kind: tool
used: Replaces the schema of an MCP tool field that is mapped to take the user's attached image, so the model passes a placeholder instead of image data.
---

## Parameters

- {{field}}: Pass "attached_image" to send the image the user attached to their latest message. Unsloth Studio inserts it after the user approves; never pass image data, a path or a URL. (enum: "attached_image")
