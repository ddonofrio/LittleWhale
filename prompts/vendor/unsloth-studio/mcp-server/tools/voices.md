---
name: voices
source: studio/backend/studio_mcp/tools/library.py:227
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Manage the voices saved in Unsloth Studio, which generate_audio takes as reference={"voice_id": ...}. save stores source under name (with its transcript and language when known); rename changes a voice's name, transcript or language; delete removes it for good.

## Parameters

- action (required): list saved voices, save a new one from source, rename (or edit) one, or delete one.
- voice_id: The voice to rename or delete.
- source: For save: the reference audio, a few seconds of clean speech; not a voice_id.
- source (object): Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- name: The voice's name.
- transcript: What the reference audio says.
- language: The reference's language.
