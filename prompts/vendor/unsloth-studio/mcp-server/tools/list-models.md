---
name: list_models
source: studio/backend/studio_mcp/tools/models.py:582
kind: tool
used: Listed with its description to every agent connected to Unsloth Studio's MCP server, and to Unsloth Studio chat when its built-in Unsloth Studio tools are on.
---

Models this Unsloth Studio can serve: loaded ones and those already downloaded.
Each entry has the id to pass to load_model, its kind and whether it is loaded.
``kind`` is read from the model's task; a model with no task is reported as "llm", which also covers embedding models and unloaded text-to-speech models Unsloth Studio cannot classify yet, so pass the kind explicitly to load_model for those.
``loaded_only`` returns just the resident models.
``model`` narrows the list to that model (empty when it is not downloaded yet) and adds Unsloth Studio's training defaults for it, which also works for a Hugging Face repo id that is not downloaded (send X-Unsloth-HF-Token for a gated repo).
``workflow`` keeps only audio models that run that Unsloth Studio Audio page (their ``audio_workflows``), such as the ids to pass to generate_audio as ``model``.
With source="catalog" it lists image, video and audio models Unsloth Studio can download, with size_bytes (decimal), low_vram and fits_now (whether it fits in the free memory of one GPU right now; null when unknown).
LLM rows are not in the catalog: list downloaded LLMs with the default source, or load a Hugging Face id.
Load a catalog row with load_model(model=id); a catalog id's kind is inferred.

## Parameters

- kind: [one of: "llm", "image", "video", "stt", "tts", "audio"]
- loaded_only: [no description]
- model: [no description]
- workflow: [one of: "speak", "clone", "edit", "convert", "music", "separate", "transcribe"]
- source: "local" lists downloaded and loaded models; "catalog" lists image, video and audio models Unsloth Studio can download.
