# Unsloth (vendored subset)

This folder holds the files LittleWhale takes from [Unsloth](https://github.com/unslothai/unsloth), copied unmodified from commit `2453070ae4802f4e14ecffd10e593c613a1f70f8` (2026-12-01). Paths match the upstream repository.

## Licenses

Unsloth is dual-licensed. The core package is under Apache-2.0 ([`LICENSE`](LICENSE)); Unsloth Studio, which every file below belongs to, is under AGPL-3.0 ([`COPYING`](COPYING) and [`studio/LICENSE.AGPL-3.0`](studio/LICENSE.AGPL-3.0)), as each file's `SPDX-License-Identifier` header states. Copyright the Unsloth AI Inc. team. Keep these license files and headers with the code.

## What LittleWhale uses

Unsloth Studio's recommended sampling settings (temperature, top P, top K, min P, presence penalty) for a model, which LittleWhale shows as the defaults of a model's settings. [`web/unsloth-sampling.mjs`](../../web/unsloth-sampling.mjs) reads the data files below and follows the resolution in `inference_config.py`.

| File | Role |
|---|---|
| [`studio/backend/utils/inference/inference_config.py`](studio/backend/utils/inference/inference_config.py) | `load_inference_config`: the model's own YAML, then its family defaults, then `default.yaml`, then fixed values |
| [`studio/backend/utils/models/model_config.py`](studio/backend/utils/models/model_config.py) | `MODEL_NAME_MAPPING` (model names to their YAML files) and `load_model_defaults` |
| [`studio/backend/assets/configs/inference_defaults.json`](studio/backend/assets/configs/inference_defaults.json) | Family defaults and their match patterns, longest first |
| [`studio/backend/assets/configs/model_defaults/`](studio/backend/assets/configs/model_defaults/) | Per-model YAML files; their `inference` blocks, and `default.yaml` |
| [`studio/frontend/src/features/chat/presets/preset-policy.ts`](studio/frontend/src/features/chat/presets/preset-policy.ts) | `mergeBackendRecommendedInference`: how the Chat UI adopts those values |
| [`studio/frontend/src/features/chat/types/runtime.ts`](studio/frontend/src/features/chat/types/runtime.ts) | `DEFAULT_INFERENCE_PARAMS`: the Chat UI's fallback for a value the backend does not give |

## What Little Whale Harness uses

The source of Unsloth Studio's chat and agent harness, as the reference for the behaviors [Little Whale Harness](../../engine/README.md) reproduces. Nothing here is run: Studio's backend is Python, so its behaviors are ported onto the engine's own hooks, and each ported file names the file it came from. [`engine/docs/provenance.md`](../../engine/docs/provenance.md) lists what was taken.

| Folder | Contents |
|---|---|
| [`studio/backend/core/inference/`](studio/backend/core/inference/) | The tool loop, tool-call parsing and healing, context management, tools, the browser agent, computer use |
| [`studio/backend/core/rag/`](studio/backend/core/rag/) | The knowledge base and the conversation archive |
| [`studio/backend/core/research/`](studio/backend/core/research/), [`research_runs.py`](studio/backend/core/research_runs.py) | Deep research |
| [`studio/backend/core/scheduled_tasks/`](studio/backend/core/scheduled_tasks/) | Scheduled tasks |
| [`studio/backend/core/`](studio/backend/core/) `tool_healing.py`, `chat_memory.py`, `agents_md.py`, `project_files.py` | Tool-call gating, learned memory, instruction files, project files |
| [`studio/backend/state/`](studio/backend/state/) | Tool policy, approvals, browser actions, computer-use state |
| [`studio/backend/utils/`](studio/backend/utils/) | Settings and limits the harness reads |
| [`studio/backend/models/inference.py`](studio/backend/models/inference.py), [`studio/backend/routes/`](studio/backend/routes/) | The request fields and the routes that drive the loop |
| [`studio/backend/integrations/unreal/`](studio/backend/integrations/unreal/) | The Unreal Editor toolsets |
| [`studio/frontend/src/features/browser/`](studio/frontend/src/features/browser/), [`studio/frontend/src/features/chat/`](studio/frontend/src/features/chat/) `utils`, `api`, `adapters` | The browser panel's page agent and gates; how the chat client composes a request |

## Updating

Copy the same files and folders from a newer Unsloth commit over these, update the commit above, check that `web/unsloth-sampling.mjs` still matches `load_inference_config`, and review the engine modules that name a changed file.
