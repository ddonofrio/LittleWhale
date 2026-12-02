---
name: Unsloth Studio MCP hints
source: studio/backend/studio_mcp/gate.py:37
kind: tool
used: Appended to (or sent as) MCP error messages so the connecting agent knows what to do next; tool-aware hints name only tools the caller's profile offers and the owner has not turned off.
---

## OFF_HINT

Source: studio/backend/studio_mcp/gate.py:37. Sent (HTTP 404, as the JSON-RPC error message and detail) only to a valid full-access API key while the /mcp switch is off.

Unsloth Studio MCP is off. The owner turns it on in Settings > Agents > Allow agent connections, or starts Unsloth Studio with UNSLOTH_STUDIO_ENABLE_MCP=1.

## TOO_LARGE

Source: studio/backend/studio_mcp/gate.py:44. Sent (HTTP 413) for an MCP request body over 4 MiB.

Unsloth Studio MCP requests are limited to 4 MiB. Send larger media as an Unsloth Studio id (gallery_id, input_id, clip_id or voice_id) or, from the Unsloth Studio computer, as a file path.

## PATH_REMOTE

Source: studio/backend/studio_mcp/inputs.py:23. Tool error when an input names a file path but the caller may not read host files.

File paths work only when the agent runs on the Unsloth Studio computer. Send data_url/data_base64 or an Unsloth Studio id instead.

## MEMORY_HINT

Source: studio/backend/studio_mcp/errors.py:46. Appended after a load or generation the memory estimate refused (tag `[memory_estimate]`).

Pass allow_oversized=true to try anyway.

## RETRY_AFTER

Source: studio/backend/studio_mcp/errors.py:166. Appended to a GPU-busy error (tag `[gpu_busy retry_after=…]`), a speech-to-text download-busy error, and 503 answers that carry Retry-After.

 Retry after {{seconds}} s.

## EMBED_DOWNLOAD_HINT

Source: studio/backend/studio_mcp/tools/text.py:39. embed: hint for HTTP 409 from the embeddings route.

Download the embedding model in Unsloth Studio first (Settings), or load an embedding GGUF with load_model(kind='llm') and call embed again.

## DECISION_API_OFF_HINT

Source: studio/backend/studio_mcp/tools/text.py:250. system_one: hint for HTTP 404 from the Decision API.

Turn on the Decision API in Settings > API.

## TIMESTAMPS_HINT

Source: studio/backend/studio_mcp/tools/audio.py:382. transcribe: hint for HTTP 400 or 501 when timestamps were asked of an engine that cannot time segments.

Timestamps need a speech-to-text model that times segments, such as Qwen3-ASR (audio.cpp) or Parakeet-TDT; pass it as model.

## ANALYZE_STT_HINT

Source: studio/backend/studio_mcp/tools/audio.py:659. analyze_audio: hint for HTTP 409 when the speech-to-text model is not downloaded.

Run transcribe once to download Unsloth Studio's speech-to-text model, or leave out expected_text.

## VOICE_NOT_FOUND

Source: studio/backend/studio_mcp/tools/library.py:200. voices: hint for HTTP 404 on rename or delete.

list_media(kind='voice') lists the saved voices.

## EXPORT_RUNNING

Source: studio/backend/studio_mcp/tools/export.py:22. export_model: error while another export runs.

Another export is running. Unsloth Studio exports one at a time, so try again when it ends.

## EXPORT_NOT_FOUND

Source: studio/backend/studio_mcp/trained_models.py:159. load_model(export=…): hint after "No export named {{name}}.".

A merged or LoRA export is found when its save_directory has two levels, such as "<run>/<name>". Available: {{available}}

## WRONG_KIND_HINT

Source: studio/backend/studio_mcp/loading.py:386. load_model: hint when the llm route could not read the model's config; only when the caller has load_model.

### With list_models

If this is an image, video or speech-to-text model, pass kind; list_models(source='catalog') shows each catalog model's kind.

### Without list_models

If this is an image, video or speech-to-text model, pass kind.

## NOT_LOADED (load_hint)

Source: studio/backend/studio_mcp/problems.py:115. Hint for a `[not_loaded kind=…]` failure.

### Caller cannot load this kind

Ask the user to load a {{what}} on the {{page}} page in Unsloth Studio, then try again.

### Chat model (kind llm)

Load a chat model with load_model first; list_models shows the downloaded ones.

### Catalog-only caller (CHAT profile)

Load {{article}} {{what}} with load_model(model=<its id in {{listed}}>) first.

### Otherwise

Load {{article}} {{what}} with load_model(kind='{{load_kind}}') first.

## NEEDS_DOWNLOAD (download_hint)

Source: studio/backend/studio_mcp/problems.py:110. Hint for a `[needs_download kind=…]` failure.

### Caller has download_model and the model is named

Call download_model(model='{{model}}', kind='{{kind}}'), follow it with get_job(kind='download', id=<its id>), then try again.

### Otherwise

Ask the user to load {{model_or_what}} on the {{page}} page in Unsloth Studio, then try again.

## MULTI_MODEL_ALWAYS (unload_hint)

Source: studio/backend/studio_mcp/problems.py:148. Hint for a `[multi_model_always kind=…]` refusal (Keep multiple models loaded set to Always).

### Caller can unload, kind unknown

Call unload_model(kind=…) for the model it names to free the GPU; retrying won't help.

### Caller can unload that kind

Call unload_model(kind='{{unload}}') to free the GPU; retrying won't help.

### Otherwise

Ask the user to unload the model it names in Unsloth Studio, or to choose When they fit; retrying won't help.

## ACTIVE_GENERATIONS (wait_hint)

Source: studio/backend/studio_mcp/problems.py:161. Hint for an `[active_generations running=…]` refusal.

### Caller has cancel

Wait for the running chats to finish, or cancel a chat you started with cancel(kind='chat', id=<its cancel_id>).

### Otherwise

Wait for the running chats to finish, then try again.

## AUDIO_RUNTIME (audio_hint)

Source: studio/backend/studio_mcp/problems.py:41. Hints for coded audio failures, after the `[code]` tag.

### runtime_missing, family_unknown_to_runtime, espeak_missing

Update the audio runtime (`unsloth studio update`), then load the model again.

### file_incomplete

Download the model again, or load another variant.

### runtime_stopped, caller can load audio models

Retry once; if it fails again, run studio_status and load_model the audio model again.

### runtime_stopped, otherwise

Retry once; if it fails again, ask the user to reload the audio model in Unsloth Studio.

### out_of_memory or gpu_unavailable, caller cannot load audio models

Ask the user to reload the audio model on the CPU in Unsloth Studio.

### out_of_memory or gpu_unavailable, caller can load audio models

Load the audio model again with device='cpu'{{variants}}.

### {{variants}} (out_of_memory with smaller variants known)

, or a smaller variant with load_model(variant=...): {{smaller_variants}}

## Notes

{{what}} is "chat model", "text-to-speech or music model", "speech-to-text model", "image model", "video model" or "model"; {{listed}} is "list_models(source='catalog')" when the caller has list_models, else "the Unsloth Studio catalog"; {{model_or_what}} is the quoted model id, or "a {{what}}" when none is named; {{page}} comes from core.inference.ensure_model PAGES.
