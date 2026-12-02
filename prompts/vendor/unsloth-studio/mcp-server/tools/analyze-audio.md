---
name: analyze_audio
source: studio/backend/studio_mcp/tools/audio.py:675
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Measure a clip: its duration, integrated loudness (LUFS), true peak (dBTP), clipped samples and where the sound starts and ends.
``audio`` is an Unsloth Studio id (such as a clip_id from generate_audio), inline base64 with a filename, or a path on the Unsloth Studio computer.
With ``expected_text`` the clip is also transcribed by the loaded or default speech-to-text model, and match_score is 1 minus the word error rate, or null when the texts are too long to align.
Nothing is added to Audio history.

## Parameters

- audio (required): Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- expected_text: The words the audio should say; adds the transcript and match_score, 1.0 when every word matches and null when the texts are too long to align.
