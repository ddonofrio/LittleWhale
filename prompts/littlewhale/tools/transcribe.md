---
name: transcribe tool
source: engine/tools/media/texts.mjs; Unsloth Studio's description (prompts/vendor/unsloth-studio/mcp-server/tools/transcribe.md) without its own speech-to-text, translation, ids, and Audio history
kind: tool
used: Sent as the description of the `transcribe` tool.
---

Transcribe speech from an audio file of your folder with the speech-to-text model.
``timestamps`` adds segments, each with its start and end in seconds; some models refuse it.
``expected_text`` adds match_score: 1 minus the word error rate against it, so 1.0 when every word matches; it is null when the texts are too long to align (over 50 million word pairs; in Chinese, Japanese and Thai each character counts as a word).

## Parameters

- audio (required): The audio file to transcribe, in your folder.
- language: The language spoken, as an ISO 639-1 code such as "en". Leave empty to detect it.
- timestamps: Also return segments with their times.
- expected_text: The words the audio should say; adds match_score, 1.0 when every word matches and null when the texts are too long to align.
