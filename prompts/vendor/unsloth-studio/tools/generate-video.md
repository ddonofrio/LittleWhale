---
name: Generate video tool
source: studio/backend/core/inference/generate_video_tool.py:43
kind: tool
used: Offered when generate_video is enabled and a text-to-video model this account may use is loaded.
---

Generate one short video clip with the video model loaded in Unsloth Studio. Write the full prompt yourself from the user's request: subject, motion, setting, style and camera. Length and size default to the loaded model's own settings. It never loads or unloads a model. This model offers clips of {{durations}} seconds. Its sizes include {{sizes}}. {{prompt_hint}}

## Parameters

- prompt (required): Full description of the clip to render
- seconds: Clip length in seconds (optional)
- width: Width in pixels (optional, with height)
- height: Height in pixels (optional, with width)
- seed: Seed to repeat a clip (optional) (only when the video job API supports a seed)

## Notes

The durations and sizes sentences are added only when the loaded model reports presets (up to four sizes); no video family currently sets a prompt_hint.
