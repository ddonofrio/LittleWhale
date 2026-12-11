---
name: generate_video tool
source: tools/littlewhale/media/generate-video.json
kind: tool
used: Sent as the description of the `generate_video` tool.
---

Generate one short video clip with the video model and save it in your folder. Write the full prompt yourself from the user's request: subject, motion, setting, style and camera. Rendering takes minutes; call it once per clip and wait for the result, which names the saved file. The user sees the clip.

## Parameters

- prompt (required): The full description of the clip: subject, motion, setting, style and camera.
- seconds: Clip length in seconds. Leave empty for the model's default.
