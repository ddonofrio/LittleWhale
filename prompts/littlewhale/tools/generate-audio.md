---
name: generate_audio tool
source: engine/tools/media/texts.mjs; the first sentence is LittleWhale's, the rest Unsloth Studio's (prompts/vendor/unsloth-studio/mcp-server/tools/generate-audio.md)
kind: tool
used: Sent as the description of the `generate_audio` tool.
---

Speak text aloud with the speech model and save the audio as a file. With reference, an audio file of your folder, speak text in the voice of that clip (reference_text is its transcript, which helps). Write instructions for the delivery, such as "calm and slow" or "an excited child".

## Parameters

- text (required): The words to speak.
- instructions: How to say it: tone, pace, emotion, accent.
- reference: An audio file of your folder whose voice to speak in. Leave empty for the model's own voice.
- reference_text: What is said in the reference clip.
