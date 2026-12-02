---
name: list_subagent_models tool
source: packages/subagent/tool-subagent/src/list-models.ts:103
kind: tool
used: Registered by the tool-subagent plugin when modelDiscovery is enabled, so the model can inspect provider, model, and effort routes for subagent model selection.
---

Inspect the routes available for explicit subagent model selection. No arguments: authorized providers. `provider`: that provider's authorized models. `provider` + `model`: that model and its reasoning efforts.

## Parameters

- provider: Provider id from the no-argument listing.
- model: Exact model id; requires provider.
