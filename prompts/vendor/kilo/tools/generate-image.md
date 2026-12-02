---
name: Generate image tool
source: packages/opencode/src/kilocode/tool/generate-image.txt
kind: tool
used: Sent as the description of the `generate_image` tool when experimental image generation is enabled in the config.
---

Generate a new image from a text prompt or edit an existing image using AI models through the Kilo Gateway or OpenRouter.

Usage notes:
  - Provide a `prompt` describing what to generate or how to edit
  - Provide a `path` (relative to the workspace) where the resulting image should be saved — the extension is auto-appended (.png/.jpg) if missing
  - Optionally provide an `image` path to an existing image to edit or transform (supports PNG, JPG, JPEG, GIF, WEBP)
  - The tool writes the image to disk and returns it inline in the chat

## Parameters

- prompt: Text description of the image to generate or the edits to apply
- path: Filesystem path (relative to the workspace) where the resulting image should be saved
- image: Optional path (relative to the workspace) to an existing image to edit; supports PNG, JPG, JPEG, GIF, and WEBP
- model: Model ID to use for image generation. Omit to use the configured default.
