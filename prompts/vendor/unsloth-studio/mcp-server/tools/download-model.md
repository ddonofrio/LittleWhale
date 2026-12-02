---
name: download_model
source: studio/backend/studio_mcp/tools/models.py:905
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server (AGENT profile) and, with a shorter text and fewer parameters, to Unsloth Studio chat's built-in Unsloth Studio tools (CHAT profile).
---

## AGENT profile (external agents at /mcp)

Download a model ahead of time without loading it, so a later load starts sooner.
The download keeps running in Unsloth Studio's download manager after this returns.
``kind`` is the kind load_model takes; unset, it comes from the catalog or the model's task. "llm", "tts" and "audio" fetch the repo (for a GGUF repo only ``variant``, by default the recommended one), "image" and "video" the files their load reads, and "stt" a speech-to-text model.
Follow it with get_job(kind="download", id=<the returned id>) and stop it with cancel(kind="model_download", id=<the same id>).
A speech-to-text download finishes before this returns, so it has no id.
load_model waits for a running download of the same model.
``hf_token`` is for gated repos. For image and video, pass the options the later load will take: they pick the files it reads, such as a pre-cast text encoder.

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

Download a model from the Unsloth Studio catalog (list_models(source="catalog")) ahead of time without loading it; kind is inferred. Follow it with get_job(kind="download", id=<the returned id>); a speech-to-text download finishes before this returns. load_model waits for a running download.

## Parameters (AGENT profile)

- model (required): [no description]
- kind: [one of: "llm", "image", "video", "stt", "tts", "audio"]
- variant: [no description]
- hf_token: [no description]
- memory_mode: Image and video. "auto" (the default) measures free VRAM and picks how much of the model to move off the GPU; "low_vram" keeps the least on the GPU, for when other GPU work is resident; "fast" and "balanced" keep more. With Keep multiple models loaded set to When they fit, an image or video model whose transformer stays on the GPU loads beside the chat model.
- speed_mode: Image and video: how hard Unsloth Studio compiles the model for speed; unset uses the model's default.
- transformer_quant: Image only: quantize the transformer on load to save VRAM; unset or "auto" lets Unsloth Studio choose.
- text_encoder_quant: Image only: quantize the text encoder on load; unset or "auto" lets Unsloth Studio choose.
- h3_task: Video, H3 models only: "fl2va" animates from a first and last frame, "ref2va" from reference images.

## Parameters (CHAT profile)

- model (required): [no description]
- kind: [one of: "llm", "image", "video", "stt", "tts", "audio"]
- variant: [no description]

## Notes

The CHAT profile description is `_CHAT_TEXT` at studio/backend/studio_mcp/tools/models.py:510; its parameters drop the ones in `_CHAT_HIDDEN` and narrow `kind`.
