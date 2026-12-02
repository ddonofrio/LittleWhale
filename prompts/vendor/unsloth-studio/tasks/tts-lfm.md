---
name: LFM speech synthesis
source: studio/backend/core/inference/inference.py:907
kind: task
used: Sent when the loaded LFM audio model reads text aloud in its TTS mode (text-to-speech on the Audio page or for chat read-aloud).
---

## System

Perform TTS in {{locale}} using a {{gender}} voice.

## User

{{text}}

## Notes

`{{locale}}` is a language name from `_TTS_LOCALES` (inference.py:865), falling back to `American English`; `{{gender}}` is `male` when the male voice is selected, otherwise `female`. The message pair is built at inference.py:3009.
