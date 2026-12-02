---
name: generate_image
source: studio/backend/studio_mcp/tools/images.py:200
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Generate or edit images with the image model loaded in Unsloth Studio (load_model(kind="image") first).
Each image is saved to the Unsloth Studio Images gallery and returned with its id and URL; images up to 1.5 MiB come back inline, larger ones as a 1024 px preview plus a link.
Width and height are pixels in multiples of studio_status image.dimension_multiple; left out, the size is 1024x1024 (an edit matches init_image).
Left out, steps and guidance come from the loaded model's defaults (studio_status image.generation_defaults).
studio_status image.prompt_hint says how the loaded model reads prompts.
With ``init_image`` it is img2img (``strength`` above 0 up to 1 sets how much is redrawn; left out, the model's default); add ``mask_image`` to inpaint (white is repainted).
``upscale`` above 1 up to 4 enlarges ``init_image`` and lightly redraws it, still guided by the prompt.
``workflow`` "edit" follows the prompt as an instruction over init_image and ``reference_images``.
``workflow`` "reference" draws a new image from the hero in init_image plus ``reference_images``; it needs init_image.
``workflow`` "outpaint" fills a padded init_image under its mask_image; it needs both.
studio_status image.workflows lists what the loaded model runs, and init_image plus reference_images hold at most image.max_condition_images images.
``seeds`` or ``prompts`` (one per image, prompts for plain text-to-image only) make a batch in one call; give both with the same length.
A refusal on memory grounds can be overridden with ``allow_oversized``.
Progress is reported while it runs.

## Parameters

- prompt (required): [no description]
- negative_prompt: [no description]
- width: [no description]
- height: [no description]
- steps: [no description]
- guidance: [no description]
- seed: [no description]
- seeds: One seed per image, at most 32: a batch in one call. With prompts, the same length.
- prompts: One prompt per image for plain text-to-image, at most 32; prompt is still required.
- batch_size: [no description]
- init_image: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- mask_image: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- reference_images: [no description]
- reference_images[]: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- workflow: [one of: "edit", "reference", "outpaint"]
- strength: [no description]
- upscale: [no description]
- allow_oversized: [no description]
- return_media: How each image comes back besides its id and links: "inline" the image when small, else a preview; "preview" a small preview image only; "link" no image data at all.
- preview_px: Long side of a preview image in pixels; default 1024.
