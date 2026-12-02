---
name: Higgs TTS 2 speech synthesis
source: studio/backend/core/inference/native_audio.py:1307
kind: task
used: Sent when a Higgs TTS 2 model generates speech from text, with the user's style instructions as the scene turn.
---

## System

Generate audio following instruction.

## Scene

{{instructions}}

## User

{{text}}

## Notes

The scene turn uses role `scene`; without instructions it defaults to `Audio is recorded from a quiet room.` (native_audio.py:1303). Codec delimiters in the scene and text are neutralized before sending.
