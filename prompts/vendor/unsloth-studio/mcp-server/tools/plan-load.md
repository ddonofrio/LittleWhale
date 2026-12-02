---
name: plan_load
source: studio/backend/studio_mcp/tools/models.py:850
kind: tool
used: Listed only to agents connected to Unsloth Studio's MCP server (AGENT profile); the chat profile withholds it.
---

Preview a load_model call without loading or downloading anything.
``kind`` unset is inferred as load_model infers it.
``variants`` lists a GGUF repo's quantizations with their size and whether each is downloaded or only partly on disk; ``download_bytes`` is what the load would still download, and ``est_gpu_bytes`` the GPU memory a downloaded GGUF chat model is estimated to take.
``residents`` are the models loaded now, and ``would_evict`` the ones this load would unload; pass the same ``device``, ``gpu_layers``, ``kv_cache_type``, ``alongside``, image or video options and ``hf_token`` you would pass to load_model.
Under Keep multiple models loaded set to Off the prediction is exact when it does not depend on where Unsloth Studio places the load; unloading another kind of model (which happens only when the load reaches the GPU), and every prediction under When they fit, is an upper bound (``would_evict_exact`` false).
Under Always nothing is unloaded and ``would_refuse`` says the load may be refused instead; unload_model(kind="all"), alongside=true or device="cpu" avoid that.

## Parameters

- model (required): [no description]
- kind: [one of: "llm", "image", "video", "stt", "tts", "audio"]
- variant: [no description]
- device: llm, tts and audio: where the model runs. "cpu" keeps the GPU free, so a resident image or video model stays loaded; to keep the chat model loaded as well, also pass alongside=true. For kind "llm" it needs a GGUF model, and a vision GGUF still uses the GPU for its projector. "gpu" is never moved to the CPU silently; placement.device reports where the model ended up. Unset or "auto" leaves the choice to Unsloth Studio, which applies a saved placement. Saved llama.cpp arguments for the model (Settings > API), such as -ngl 0, still apply under "gpu".
- alongside: llm, tts and audio: keep the chat and speech models already loaded instead of replacing the active one. Needs Keep multiple models loaded set to When they fit or Always; under Off it is ignored. It never keeps image or video models. Under Always, a device="cpu" load beside a serving chat model sends it automatically. alongside_applied says whether the earlier chat model is still serving.
- memory_mode: Image and video. "auto" (the default) measures free VRAM and picks how much of the model to move off the GPU; "low_vram" keeps the least on the GPU, for when other GPU work is resident; "fast" and "balanced" keep more. With Keep multiple models loaded set to When they fit, an image or video model whose transformer stays on the GPU loads beside the chat model.
- speed_mode: Image and video: how hard Unsloth Studio compiles the model for speed; unset uses the model's default.
- transformer_quant: Image only: quantize the transformer on load to save VRAM; unset or "auto" lets Unsloth Studio choose.
- text_encoder_quant: Image only: quantize the text encoder on load; unset or "auto" lets Unsloth Studio choose.
- h3_task: Video, H3 models only: "fl2va" animates from a first and last frame, "ref2va" from reference images.
- hf_token: [no description]
- gpu_layers: GGUF models: how many layers to put on the GPU (0 runs on the CPU); unset lets Unsloth Studio fit as many as it can.
- kv_cache_type: GGUF chat models: the KV cache type; "q8_0" roughly halves the context memory of "f16".
