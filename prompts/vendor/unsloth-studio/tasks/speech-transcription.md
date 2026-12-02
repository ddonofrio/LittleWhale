---
name: Speech-to-text transcription
source: studio/backend/core/inference/stt_mtmd_sidecar.py:103
kind: task
used: Sent with the recorded audio to a llama.cpp multimodal speech-recognition sidecar (such as Qwen3-ASR) for dictation and Audio page transcription, at temperature 0.
---

## System (optional)

{{context}}

## User

Transcribe the audio.

## Notes

The user message holds the WAV audio as `input_audio` followed by this text (payload built at studio/backend/core/inference/stt_mtmd_sidecar.py:1626). The system turn is added only when the caller supplies context text that biases recognition. When a language is forced, the assistant turn is prefilled with `language {{language}}<asr_text>`.
