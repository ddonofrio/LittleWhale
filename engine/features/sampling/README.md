# sampling

## What it does

The sampling settings each model request is sent with: temperature, top P, top K, min P, and the presence, frequency, and repetition penalties. For each field, highest first: the harness's own setting, the agent model's setting in the definition (`models[].sampling`), the recommendation of a family table, and otherwise nothing, so the provider keeps its own.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `samplingDefaults` | select `none`, `kilo-families`, `unsloth-families` | unsloth-families / none / kilo-families / unsloth-families |
| `temperature`, `topP`, `minP`, `presencePenalty`, `frequencyPenalty`, `repetitionPenalty` (advanced) | number in hundredths (70 sends 0.7), or no limit for the agent's or table's | no limit in every preset |
| `topK` (advanced) | number −1–200, or no limit | no limit in every preset |

Ranges: temperature 0–200, top P and min P 0–100, the presence and frequency penalties −200–200, the repetition penalty 1–200.

```js
options: { sampling: { samplingDefaults: "none", temperature: 20 } }
```

With `unsloth-families`, a Qwen3 model gets Unsloth Studio's thinking settings (0.6 / 0.95 / 20 / 0) when the request thinks and its non-thinking ones (0.7 / 0.8 / 20 / 0) when it does not; whether it thinks is the agent model's effort, else the reasoning feature's `thinkingDefault`.

## How it works

[`families.mjs`](families.mjs) holds the two tables; [`rule.mjs`](rule.mjs) resolves each field. [`plugin.mjs`](plugin.mjs) resolves the settings around every model call (`llm/stream`), for the model the call actually goes to, and sets them as the request's `sampling` field, which the gateway's request-fields transform writes. Because it runs on every attempt, a retry carries the same settings as the first request.

## What it took from which project

Kilo Code's `ProviderTransform.temperature`, `topP`, `topK` (Gemini, GLM, MiniMax, Kimi, Ling; MIT, commit 7c44bcc). Unsloth Studio's family table, read from the vendored `inference_defaults.json`, its five recommended fields, and its Qwen3 thinking table (AGPL-3.0, commit 2453070). DeepSeek Harness sends no sampling settings of its own.

## Limits

- A model no table knows gets no settings, also under `unsloth-families`: Unsloth Studio's `default.yaml` and per-model files are not read.
- Kilo Code's rules that depend on its own gateway's provider ids, and its check that a model supports a temperature, are left out.
- The harness's per-model list (`modelSampling` in the design) is the definition's `models[].sampling`.
- Settings go only to Chat Completions routes; on other routes the gateway leaves them out with a note.
