---
name: generate_video
source: studio/backend/studio_mcp/tools/video.py:124
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Start a video with the video model loaded in Unsloth Studio (load_model(kind="video") first) and return its job at once.
Poll get_job(kind="video", id=...) until it is completed, which returns a thumbnail and the video's URL.
Unsloth Studio renders one video at a time: while one runs, another call is refused with HTTP 409, so wait for the first to finish.
``seconds`` is a number or a string and ``size`` is "WIDTHxHEIGHT" from studio_status video.size_presets; leave them out to use the model's defaults.
``model`` names a video model for Unsloth Studio to switch to when its automatic model switching is on; otherwise the loaded model runs.
``first_frame`` starts the video from an image and ``last_frame`` ends it on one, where the model takes it.
``reference_images`` and ``reference_audios`` condition a references model (studio_status video.references).
The job carries the ``seed`` it used; pass it again with the same settings to repeat a take.
studio_status video.prompt_hint says how the loaded model reads prompts.

## Parameters

- prompt (required): [no description]
- seconds: Clip length in seconds, a number or a string; left out, the model's default.
- size: [no description]
- first_frame: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- model: [no description]
- last_frame: Image the clip ends on (studio_status video.supports_last_frame).
- last_frame (object): Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- reference_images: Up to 9 subject, style or scene references, called <Picture 1>, <Picture 2>, ... in the prompt (studio_status video.references).
- reference_images[]: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- reference_audios: Up to 3 voice or score references of up to 24 MB each, called <Audio 1>, ... in the prompt; they need reference_images.
- reference_audios[]: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_base64`` with a ``filename``, or an Unsloth Studio id: ``input_id`` (an uploaded clip), ``clip_id`` (an Audio history clip), ``voice_id`` (a saved voice) or ``video_id`` (the sound of a clip in the Unsloth Studio Video gallery, optionally trimmed to ``start_s``..``end_s`` seconds). Inline data rides in the MCP request, which is limited to 4 MiB.
- negative_prompt: What the video should avoid.
- seed: Reuse a take's seed to repeat it; left out or -1, Unsloth Studio picks one and returns it.
- steps: Denoising steps; left out, the model's default.
- guidance: Guidance scale; left out, the model's default.
- num_frames: Frame count instead of seconds; send one of them.
- fps: Playback frame rate; left out, the model's default.
