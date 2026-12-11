---
name: analyze_audio tool
source: engine/tools/media/texts.mjs; Unsloth Studio's description (prompts/vendor/unsloth-studio/mcp-server/tools/analyze-audio.md) without its ids and Audio history
kind: tool
used: Sent as the description of the `analyze_audio` tool.
---

Measure a clip: its duration, integrated loudness (LUFS), true peak (dBTP), clipped samples and where the sound starts and ends.
``audio`` is an audio file of your folder, such as one generate_audio saved.
With ``expected_text`` the clip is also transcribed by the speech-to-text model, and match_score is 1 minus the word error rate, or null when the texts are too long to align.

## Parameters

- audio (required): The audio file to measure, in your folder.
- expected_text: The words the audio should say; adds the transcript and match_score, 1.0 when every word matches and null when the texts are too long to align.
