---
name: Agent Manager models tool
source: packages/opencode/src/kilocode/tool/agent-manager-models.ts:71
kind: tool
used: Sent as the description of the `agent_manager_models` tool, built from agent-manager-models.txt plus an inline paragraph about task subagent model selection.
---

Search the models available to Agent Manager sessions and inspect their reasoning variants.

Use this tool before `agent_manager` when you need to pick a model or reasoning effort. Results are grouped by model, not by provider, and list every provider that offers each model so you can constrain the provider when needed. With no arguments it returns the top available models (capped at 20); pass `query` to search by model name or ID, and `offset` to page further. The query is matched leniently: it is case-insensitive, ignores spacing and punctuation, and is order-independent, so `opus claude`, `glm5.2`, and `gpt5` all work. You do not need the exact model name.

Each result includes the model name, its reasoning variant names, and the providers that offer it. Pass the model name back as the `agent_manager` task `model`; pass one of the listed provider IDs as the task `provider` when the provider must be explicit. When `provider` is omitted, Agent Manager resolves it automatically, preferring the one used by the current turn and falling back to the Kilo Gateway.

Also use this tool before choosing model, provider, or variant for the task subagent tool. You may choose these settings to suit the subagent task without creating an Agent Manager session.

## Parameters

- query: Case-insensitive search across model names and IDs (e.g. 'opus', 'glm 5.2')
- offset: Result offset for pagination (default 0)
- limit: Maximum models to return (default 20; hard-capped at 20 to keep output small)
