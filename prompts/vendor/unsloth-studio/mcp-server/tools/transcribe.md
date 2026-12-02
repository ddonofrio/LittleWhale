---
name: transcribe
source: studio/backend/studio_mcp/tools/audio.py:563
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Transcribe speech with Unsloth Studio's speech-to-text, or translate it to English with ``translate``.
``audio`` is inline base64 with a filename, a path on the Unsloth Studio computer, or an Unsloth Studio id.
Audio over 25 MB, given by id, or sent with ``speakers`` is stored with Unsloth Studio first and its transcript is saved to Audio history (``saved_to_history``); translation needs a smaller file.
``timestamps`` adds segments and needs a model that times them, such as Qwen3-ASR (audio.cpp) or Parakeet-TDT; others refuse it, and translation has none.
``speakers`` labels who speaks each segment and needs a model that tells speakers apart.
``expected_text`` adds match_score: 1 minus the word error rate against it, so 1.0 when every word matches; it is null when the texts are too long to align (over 50 million word pairs; in Chinese, Japanese and Thai each character counts as a word).
A missing model is downloaded first.
Without ``model`` the loaded speech-to-text model or Unsloth Studio's default is used.

## Parameters

- audio (required): Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- language: [no description]
- translate: [no description]
- timestamps: [no description]
- speakers: Label who speaks each segment (segments[].speaker); needs a model that tells speakers apart, such as MOSS-Transcribe-Diarize or VibeVoice-ASR.
- expected_text: The words the audio should say; adds match_score, 1.0 when every word matches and null when the texts are too long to align.
- model: [no description]
