# auxiliary-model

## What it does

The model that auxiliary requests, such as titles and summaries, go to: the harness's auxiliary model when it names one, else the calling agent's current model. There is no cloud fallback.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `auxiliaryModel` | text: empty, `auto`, or `<provider id>/<model id>` | empty / empty / auto / empty |

```js
options: { "auxiliary-model": { auxiliaryModel: "local/qwen3-0.6b" } }
```

`auto` picks among the agents' models: Gemini Flash, then GPT nano, then Claude Haiku, the greatest id within a family; with none, the calling agent's model. A provider id the definition does not have stops compile with a sentence naming it.

A feature that makes auxiliary requests injects the `littlewhaleAuxiliary` service and calls `route(agent)`, which returns `{ provider, model, source }` (`source` is `harness` or `agent`), or null.

## How it works

[`rule.mjs`](rule.mjs) resolves the option to a runtime route at compile time; [`plugin.mjs`](plugin.mjs) provides the service.

## What it took from which project

Kilo Code's small-model family priority (`provider.ts`, `smallModelFamilyPriority`; MIT, commit 7c44bcc), with the family read from the model id instead of a catalog. DeepSeek Harness's title provider and compaction take an optional provider and model in the same way; Unsloth Studio uses the same model.

## Limits

- No feature makes auxiliary requests through it yet; its tests use a stand-in.
- Kilo Code's `kilo-auto/small` and its gateway fallback, both cloud services, are left out.
