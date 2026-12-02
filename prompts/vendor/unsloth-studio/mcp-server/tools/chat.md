---
name: chat
source: studio/backend/studio_mcp/tools/text.py:104
kind: tool
used: Listed only to agents connected to Unsloth Studio's MCP server (AGENT profile); the chat profile withholds it because it would re-enter the calling chat.
---

Chat with the model loaded in Unsloth Studio and return its reply.
Send either ``prompt`` (one user turn) or ``messages`` (the whole conversation), plus an optional ``system`` prompt.
``images`` go with the last user turn and need a vision model.
``model`` names which loaded model should answer; without it the active one does.
Load a model with load_model first.
A thinking model spends tokens on reasoning before the reply, so leave ``max_tokens`` unset or give it a few hundred or more.
``enable_thinking`` turns that reasoning on or off, and ``reasoning_effort`` sets its depth on models with effort levels.
``response_format`` asks for JSON ({"type": "json_object"}) or a JSON schema; a backend that cannot constrain the reply refuses it.
Unsloth Studio's server-side tools are not used.
While the reply is being written, the call reports progress every few seconds.
To be able to stop a long reply from another call, pass your own ``cancel_id`` (8-64 letters, digits, - or _) and call cancel(kind="chat", id=cancel_id).

## Parameters

- messages: [no description]
- prompt: [no description]
- system: [no description]
- images: [no description]
- images[]: Exactly one of ``path`` (a file on the Unsloth Studio computer), ``data_url`` (data:image/png|jpeg|webp;base64,...), ``gallery_id`` (an image in the Unsloth Studio Images gallery) or ``video_id`` (one frame of a clip in the Unsloth Studio Video gallery, picked by ``frame``: "first", "last" or seconds from the start; default "first"). Inline data rides in the MCP request, which is limited to 4 MiB.
- max_tokens: [no description]
- temperature: [no description]
- enable_thinking: Turn a thinking model's reasoning on or off; unset keeps the model's default.
- reasoning_effort: Reasoning depth on models with effort levels; unset keeps the model's default.
- response_format: Constrain the reply, e.g. {"type": "json_object"} or {"type": "json_schema", "json_schema": {...}}; a backend that cannot constrain it refuses the request.
- model: [no description]
- cancel_id: [no description]
