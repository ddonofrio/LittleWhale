---
name: Make a short film
source: studio/backend/studio_mcp/prompts.py:136
kind: preset
used: Returned by the MCP prompt make_short_film (title "Make a short film") when an agent connected to /mcp requests it with an idea and an optional length; {{facts}} is read live from Unsloth Studio, and the whole text is capped at 4000 characters.
---

Make a short film of about {{length}} seconds with Unsloth Studio.
Idea: {{idea}}

What Unsloth Studio has now:
{{facts}}

Steps:
1. Call studio_status to see the GPUs and what Unsloth Studio has loaded.
2. Call list_models(source="catalog", kind="video") and pick a row with fits_now true, or a low_vram row on a small GPU.
3. Call load_model(model=<id>, kind="video"); Unsloth Studio downloads it first if needed.
4. Write a shot list: Unsloth Studio video models make clips of a few seconds, so plan several short shots that add up to about {{length}} seconds.
5. Call generate_video once per shot with a self-contained prompt, keeping characters, style and lighting the same in every shot.
6. Poll get_job(kind="video", id=<job id>) until each shot is completed and keep its URL.
7. Call unload_model(kind="video") before loading an audio model, so Unsloth Studio has room.
8. For music, load a list_models(source="catalog", kind="audio", workflow="music") row and call generate_audio(workflow="music", mode="song", instrumental=true, duration_s=<length>). Not every music model makes an instrumental song: if Unsloth Studio refuses mode="song", the model makes sound effects only, so call mode="sfx" with text describing the sound or pick another row; if it says the model always sings, set instrumental=false and pass lyrics. For a voice-over, load a list_models(source="catalog", kind="tts", workflow="speak") row and call generate_audio(workflow="speak", text=<script>).
9. Unload each model when you are done with it, then download the clips and audio from their Unsloth Studio URLs and stitch them yourself, for example with ffmpeg.

## {{facts}}: every read failed

Unsloth Studio could not be read from here: call studio_status and list_models(source="catalog") first.

## {{facts}}: otherwise

{{gpu_line}}
{{loaded_line}}
Catalog models that fit now, smallest first (Unsloth Studio, at most 5 each):
- video: {{id}} ({{size}} GB), ...
- audio (music): {{id}} ({{size}} GB), ...
- tts (speak): {{id}} ({{size}} GB), ...

## {{gpu_line}} and {{loaded_line}}: studio_status could not be read

Unsloth Studio could not be read from here: call studio_status and list_models(source="catalog") first.

## {{gpu_line}}: GPU memory known

Unsloth Studio free GPU memory: GPU {{index}} {{free}} GB free of {{total}} GB; ...

## {{gpu_line}}: no GPU memory reported

Unsloth Studio reports no GPU memory right now; check studio_status before loading.

## {{loaded_line}}: models loaded

Unsloth Studio has loaded: {{model_ids}}.

## {{loaded_line}}: nothing loaded

Unsloth Studio has no model loaded.

## Catalog line: no fitting model

- {{kind}}: no Unsloth Studio catalog model fits the free GPU memory now; unload a model or try a low_vram row.

## Catalog line: listing failed

- {{kind}}: unknown; call list_models(kind="{{kind}}") yourself.

## Description and arguments

Plan and render a short film with Unsloth Studio: video shots, then music or a voice-over.

Args:
    idea: What the film is about.
    length_seconds: The total length to aim for, in seconds.

- idea (required): What the film is about.
- length_seconds: The total length to aim for, in seconds. (default "20")

## Notes

{{idea}} is the argument stripped and clipped to 800 characters plus "…"; {{length}} is length_seconds stripped, or "20" when empty. The prompt is offered only to the AGENT profile and hidden while studio_status or list_models is turned off. The catalog line labels use the Audio page a film needs (studio/backend/studio_mcp/prompts.py:18).
