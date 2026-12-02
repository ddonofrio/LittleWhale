---
name: generate_audio
source: studio/backend/studio_mcp/tools/audio.py:298
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server and to Unsloth Studio chat's built-in Unsloth Studio tools; the cancel_id text depends on whether the caller has cancel.
---

## AGENT profile (external agents at /mcp)

Run an Audio page workflow with the audio model loaded in Unsloth Studio, or with ``model`` (an id from list_models(workflow=...)), which Unsloth Studio loads first when "Switch model by request" is on in Settings > API; a model that cannot run the workflow is refused before anything is unloaded, and the refusal names the pages it runs on. Clips are saved to Audio history and returned as links, or inline with return_media="inline" when the WAV fits 1.5 MiB. clone: speak ``text`` in the voice of ``reference`` (a clip, or a saved voice as voice_id; ``reference_text`` is its transcript). speak: ``text`` in the loaded model's default voice, or a saved voice via ``reference``. edit: change the words or delivery of ``source`` per ``edit``. convert: make ``source`` sound like ``target``. music: ``mode`` song or sfx from ``text`` (the style) and ``lyrics``; ``variations`` up to 4 share a group_id. separate: split ``source`` into stems or speakers, or clean, isolate the voice of, or restore it into one file, per the loaded model. ``options`` are the loaded model's ``audio_options`` that studio_status lists, such as a built-in ``voice``. Audio inputs are an Unsloth Studio id, inline base64 with a filename, or a path on the Unsloth Studio computer. Failures start with a [code] tag, such as [runtime_stopped] (retry once, then reload) or [out_of_memory] (CPU or a smaller variant).

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

Run an Audio page workflow with the audio model loaded in Unsloth Studio, or with ``model`` (an id from list_models(workflow=...)), which Unsloth Studio loads first when "Switch model by request" is on in Settings > API; a model that cannot run the workflow is refused before anything is unloaded, and the refusal names the pages it runs on. Clips are saved to Audio history and returned as links, or inline with return_media="inline" when the WAV fits 1.5 MiB. clone: speak ``text`` in the voice of ``reference`` (a clip, or a saved voice as voice_id; ``reference_text`` is its transcript). speak: ``text`` in the loaded model's default voice, or a saved voice via ``reference``. edit: change the words or delivery of ``source`` per ``edit``. convert: make ``source`` sound like ``target``. music: ``mode`` song or sfx from ``text`` (the style) and ``lyrics``; ``variations`` up to 4 share a group_id. separate: split ``source`` into stems or speakers, or clean, isolate the voice of, or restore it into one file, per the loaded model. ``options`` are the loaded model's ``audio_options`` that studio_status lists, such as a built-in ``voice``. Audio inputs are an Unsloth Studio id, inline base64 with a filename, or a path on the Unsloth Studio computer. Failures start with a [code] tag, such as [runtime_stopped] (retry once, then reload) or [out_of_memory] (CPU or a smaller variant).

## Parameters (AGENT profile)

- workflow (required): [one of: "clone", "speak", "edit", "convert", "music", "separate"]
- model: [no description]
- text: [no description]
- language: [no description]
- instructions: [no description]
- reference: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- source: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- emotion: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- target: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- reference_text: [no description]
- source_text: [no description]
- mode: [one of: "song", "sfx", "edit"]
- lyrics: [no description]
- instrumental: [no description]
- duration_s: [no description]
- variations: [no description]
- cancel_id: Your id for this run, so cancel(kind='audio', id=...) can stop it from another call; made when omitted and returned as cancel_id.
- edit: [no description]
- convert: [no description]
- speed: [no description]
- seed: [no description]
- max_tokens: [no description]
- return_media: How each clip comes back besides its id and links: "link" (default) links only; "inline" the WAV itself when it fits 1.5 MiB; "preview" is the same as "link" for audio.
- preview_px: Unused for audio, which has no preview.
- options: [no description]

## Parameters (CHAT profile)

- workflow (required): [one of: "clone", "speak", "edit", "convert", "music", "separate"]
- model: [no description]
- text: [no description]
- language: [no description]
- instructions: [no description]
- reference: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- source: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- emotion: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- target: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- reference_text: [no description]
- source_text: [no description]
- mode: [one of: "song", "sfx", "edit"]
- lyrics: [no description]
- instrumental: [no description]
- duration_s: [no description]
- variations: [no description]
- cancel_id: Your id for this run; made when omitted and returned as cancel_id.
- edit: [no description]
- convert: [no description]
- speed: [no description]
- seed: [no description]
- max_tokens: [no description]
- return_media: How each clip comes back besides its id and links: "link" (default) links only; "inline" the WAV itself when it fits 1.5 MiB; "preview" is the same as "link" for audio.
- preview_px: Unused for audio, which has no preview.
- options: [no description]
