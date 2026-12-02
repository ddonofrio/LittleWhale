---
name: datasets
source: studio/backend/studio_mcp/tools/data.py:96
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server and to Unsloth Studio chat's built-in Unsloth Studio tools; the start_training lines appear only where start_training is offered.
---

## AGENT profile (external agents at /mcp)

Training datasets.
"list": datasets uploaded to Unsloth Studio and Hugging Face datasets already downloaded.
"check_format" (``name``: a Hub repo id or a listed dataset's id): the detected format, columns and a suggested column mapping.
"download" (``repo_id``): start downloading a Hub dataset; "status" (``repo_id``): how that download is going.
"upload": save a .csv, .json, .jsonl or .parquet file sent as ``data_base64`` with its ``filename``, or ``rows`` as JSONL.
Put a listed or uploaded dataset's ``ref`` in start_training's config.local_datasets.
"upload_images" (``name``, ``images``, optional ``captions``): add captioned images to the image dataset ``name``, creating it if needed.
Pass that ``name`` as config.data_dir to start_training kind "diffusion".
A ref lasts until Unsloth Studio restarts; after a restart, list or upload again for a new one.
``hf_token`` is for gated datasets.

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

Training datasets.
"list": datasets uploaded to Unsloth Studio and Hugging Face datasets already downloaded.
"check_format" (``name``: a Hub repo id or a listed dataset's id): the detected format, columns and a suggested column mapping.
"download" (``repo_id``): start downloading a Hub dataset; "status" (``repo_id``): how that download is going.
"upload": save a .csv, .json, .jsonl or .parquet file sent as ``data_base64`` with its ``filename``, or ``rows`` as JSONL.

"upload_images" (``name``, ``images``, optional ``captions``): add captioned images to the image dataset ``name``, creating it if needed.

A ref lasts until Unsloth Studio restarts; after a restart, list or upload again for a new one.
``hf_token`` is for gated datasets.

## Parameters

- action (required): [one of: "list", "check_format", "download", "status", "upload", "upload_images"]
- name: [no description]
- repo_id: [no description]
- is_vlm: [no description]
- subset: [no description]
- train_split: [no description]
- hf_token: [no description]
- filename: upload: the file's name; its extension picks the format.
- data_base64: upload: the file's bytes, base64; at most about 3 MiB.
- rows: upload: examples as JSON objects, saved as JSONL.
- images: upload_images: PNG, JPEG or WebP images to add.
- images[]: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- captions: upload_images: one caption per image, in order; empty for none.
