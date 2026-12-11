# Vendored: Unsloth Studio's chat, as LittleWhale models it

The agent, swarm, harness, and workflow under `agents/vendor/unsloth-studio`, `swarms/vendor/unsloth-studio`, `harnesses/vendor/unsloth-studio`, and `workflows/vendor/unsloth-studio` reproduce Unsloth Studio's chat as a new chat starts on a fresh install, at commit `2453070ae4802f4e14ecffd10e593c613a1f70f8`, as vendored in `vendor/unsloth`. Unsloth Studio is licensed under the AGPL-3.0 ([LICENSE.AGPL-3.0](LICENSE.AGPL-3.0)). Paths below are relative to `vendor/unsloth/studio`.

## The agent

**Studio Chat** has no prompt of its own: a new chat's system prompt is empty (`frontend/src/features/chat/types/runtime.ts:75-91`), and the backend adds the date line and the tool nudge (`backend/routes/inference.py`), which the engine's `unsloth` preset adds too. Its tools are those a new chat starts with on a model that calls tools: `web_search` (toggle on) and the code tools `python`, `terminal`, `edit_file`, `view_image` (toggle on, `api/chat-adapter.ts:2487-2496`), which the library keeps as `web_search`, `python`, `bash`, `edit`, and `read_image`. The toggle defaults come from Studio's chat runtime store, which the vendored subset lacks; they were read from the installed Studio's built frontend.

Off by default, so left out: deep research, learned memory, documents (RAG), image generation, MCP, the browser tools, computer use, and skills. `render_html` is offered only to API callers that send no tool list.

## Swarm, harness, workflow

Studio has no subagents and no delegation, so the swarm is the agent alone. The harness holds the engine's `unsloth` preset with no change, and the workflow is a chat with it.

## What LittleWhale does not reproduce yet

- Studio adds `search_conversation` once a chat has been compacted; the agent does not list `knowledge_search`.
- `view_image` is dropped for models without vision in Studio; `read_image` is offered to every model.
- The prompts of Studio's background calls (chat title, conversation summary, deep research's steps) are in `prompts/vendor/unsloth-studio/tasks`.
