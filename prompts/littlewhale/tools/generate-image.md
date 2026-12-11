---
name: generate_image tool
source: tools/littlewhale/media/generate-image.json
kind: tool
used: Sent as the description of the `generate_image` tool.
---

Generate one image with the image model, or edit an image of your folder, and save it in your folder. Write the full prompt yourself from the user's request: subject, setting, style, lighting and composition. To edit, give the image's path in image and say in the prompt what to change. The result names the saved file; the user sees the image.

## Parameters

- prompt (required): The full image prompt: subject, setting, style, lighting and composition. To edit an image, say what to change.
- image: An image of your folder to edit (PNG, JPEG, WebP, or GIF). Leave empty to make a new picture.
