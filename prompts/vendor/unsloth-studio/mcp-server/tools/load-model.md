---
name: load_model
source: studio/backend/studio_mcp/tools/models.py:667
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server (AGENT profile) and, with a shorter text and fewer parameters, to Unsloth Studio chat's built-in Unsloth Studio tools (CHAT profile).
---

## AGENT profile (external agents at /mcp)

Load a model into Unsloth Studio, downloading it first if needed, and report progress while it loads.
``kind`` unset infers the kind from the catalog or the model's task (a checkpoint or export is "llm"); "llm" covers chat, vision, embedding and audio models, and the "tts" and "audio" kinds list_models reports load the same way; "image" and "video" load the generation models and "stt" a speech-to-text model (downloaded first when needed).
``model`` is an id from list_models or a Hugging Face repo id; ``variant`` picks a GGUF quantization such as Q4_K_M.
``max_seq_length`` 0 lets Unsloth Studio choose the context, and ``load_in_4bit`` picks 4-bit weights (both llm only); an llm setting left unset comes from the model's saved load settings in Unsloth Studio, else its default.
``hf_token`` is for gated repos.
The call waits up to ``wait_s`` seconds (at most 240); set the client's tool timeout above that, or pass wait_s=50 under Codex's 60 s default.
A load that is still running then returns ``loaded`` false, ``status`` "loading" and a ``job_id``: it keeps running in Unsloth Studio, and get_job(kind="load", id=job_id, wait_s=…) follows it to the same result.
Calling load_model again with the same arguments while that load runs follows it instead of starting another, and so does a call without ``variant`` or other load options for a chat model Unsloth Studio is already loading.
Loading may unload other models to make room, for example a chat model to fit an image model; ``evicted`` lists them and ``evicted_slots`` gives each one's kind.

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

Load an image, video or speech-to-text model from the Unsloth Studio catalog (list_models(source="catalog")) beside the chat model, downloading it first if needed, and wait until it is loaded. kind is inferred from the catalog. The chat model is never unloaded: a load that needs its memory is refused, and the user decides. ``evicted`` lists other models it unloaded.

## Parameters (AGENT profile)

- model: [no description]
- checkpoint: Load a training checkpoint instead of model: a name from list_training_runs(include_checkpoints=true), "<run folder>" or "<run folder>/checkpoint-N". It becomes the active model: chat with it by leaving chat's model unset.
- export: Load an export instead of model: its output name as export_model and get_job(kind="export") report it, relative to Unsloth Studio's exports folder. A merged or LoRA export is found when its save_directory has two levels, such as "<run>/<name>"; variant picks a GGUF export's quantization. It becomes the active model: chat with it by leaving chat's model unset.
- kind: [one of: "llm", "image", "video", "stt", "tts", "audio"]
- variant: [no description]
- memory_mode: Image and video. "auto" (the default) measures free VRAM and picks how much of the model to move off the GPU; "low_vram" keeps the least on the GPU, for when other GPU work is resident; "fast" and "balanced" keep more. With Keep multiple models loaded set to When they fit, an image or video model whose transformer stays on the GPU loads beside the chat model.
- speed_mode: Image and video: how hard Unsloth Studio compiles the model for speed; unset uses the model's default.
- transformer_quant: Image only: quantize the transformer on load to save VRAM; unset or "auto" lets Unsloth Studio choose.
- text_encoder_quant: Image only: quantize the text encoder on load; unset or "auto" lets Unsloth Studio choose.
- h3_task: Video, H3 models only: "fl2va" animates from a first and last frame, "ref2va" from reference images.
- max_seq_length: [no description]
- load_in_4bit: [no description]
- device: llm, tts and audio: where the model runs. "cpu" keeps the GPU free, so a resident image or video model stays loaded; to keep the chat model loaded as well, also pass alongside=true. For kind "llm" it needs a GGUF model, and a vision GGUF still uses the GPU for its projector. "gpu" is never moved to the CPU silently; placement.device reports where the model ended up. Unset or "auto" leaves the choice to Unsloth Studio, which applies a saved placement. Saved llama.cpp arguments for the model (Settings > API), such as -ngl 0, still apply under "gpu".
- alongside: llm, tts and audio: keep the chat and speech models already loaded instead of replacing the active one. Needs Keep multiple models loaded set to When they fit or Always; under Off it is ignored. It never keeps image or video models. Under Always, a device="cpu" load beside a serving chat model sends it automatically. alongside_applied says whether the earlier chat model is still serving.
- kv_cache_type: GGUF chat models: the KV cache type; "q8_0" roughly halves the context memory of "f16".
- gpu_layers: GGUF models: how many layers to put on the GPU (0 runs on the CPU); unset lets Unsloth Studio fit as many as it can.
- hf_token: [no description]
- wait_s: Seconds to wait for the load, 0 to 240 (unset: 240). Raise the client's tool timeout above 240 s, or pass 50 under Codex's 60 s default. The load keeps running in Unsloth Studio either way.

## Parameters (CHAT profile)

- model: [no description]
- kind: [one of: "image", "video", "stt"]
- variant: [no description]
- memory_mode: Image and video. "auto" (the default) measures free VRAM and picks how much of the model to move off the GPU; "low_vram" keeps the least on the GPU, for when other GPU work is resident; "fast" and "balanced" keep more. With Keep multiple models loaded set to When they fit, an image or video model whose transformer stays on the GPU loads beside the chat model.

## Notes

The CHAT profile description is `_CHAT_TEXT` at studio/backend/studio_mcp/tools/models.py:504; its parameters drop the ones in `_CHAT_HIDDEN` and narrow `kind`.
