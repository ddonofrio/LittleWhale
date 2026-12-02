---
name: unload_model
source: studio/backend/studio_mcp/tools/models.py:797
kind: tool
used: Listed to agents connected to Unsloth Studio's MCP server (AGENT profile) and, with a shorter text and a narrowed kind, to Unsloth Studio chat's built-in Unsloth Studio tools (CHAT profile).
---

## AGENT profile (external agents at /mcp)

Unload a model to free memory.
Without ``model`` the active one of that kind is unloaded; image and video have one slot each, so ``model`` is ignored there.
For "image", "video" and "stt", a load_model of that kind still running is stopped too (a speech-to-text load past its download is unloaded once it finishes, after this call if it takes longer than 240 s; an image or video load is ended by its load id, even one whose request has not reached Unsloth Studio yet, and never a newer load of the slot).
kind "all" unloads every chat, speech, image, video and speech-to-text model in one call, stopping image, video and speech-to-text loads as those kinds do, and lists them under ``unloaded``.
The embedding model is managed by Unsloth Studio and is not unloaded here.
``unloaded`` is false when nothing matching was loaded.

## CHAT profile (Unsloth Studio chat's built-in Unsloth Studio tools)

Unload the image, video or speech-to-text model (kind "image", "video" or "stt") to free memory. The chat model is never unloaded here.

## Parameters (AGENT profile)

- kind: [one of: "llm", "image", "video", "stt", "tts", "audio", "all"]
- model: [no description]

## Parameters (CHAT profile)

- kind (required): [one of: "image", "video", "stt"]
- model: [no description]

## Notes

The CHAT profile description is `_CHAT_TEXT` at studio/backend/studio_mcp/tools/models.py:515; its parameters drop the ones in `_CHAT_HIDDEN` and narrow `kind`.
