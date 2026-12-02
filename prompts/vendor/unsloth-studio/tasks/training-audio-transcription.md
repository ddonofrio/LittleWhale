---
name: Training sample for audio transcription
source: studio/backend/utils/datasets/audio_rows.py:77
kind: data
used: Written into every training example when Studio fine-tunes an audio-input model on an audio-and-transcript dataset; the assistant turn is the transcript label.
---

## System

You are an assistant that transcribes speech accurately.

## User

Please transcribe this audio.

## Notes

The user turn holds the audio (preceded by any image slots) before this text (audio_rows.py:86).
