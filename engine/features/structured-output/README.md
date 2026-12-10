# structured-output

## What it does

Makes the lead agent's answer a JSON object that fits a schema: reported through the `structured_output` tool, or asked of the server's JSON mode and checked. A turn without a fitting answer is asked again, then ends with an error.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `schema` | text: a JSON Schema whose type is `object`; empty turns the feature off | empty | empty | empty | empty |
| `structuredOutputMode` | select: `tool`, `tool-required`, `response-format` | `tool` | `tool` | `tool-required` | `response-format` |
| `structuredOutputRetries` | number, 0 to 10 | 2 | 0 | 0 | 0 |

```js
options: { "structured-output": { schema: JSON.stringify({ type: "object", properties: { answer: { type: "integer" } }, required: ["answer"] }) } }
```

The answer's text is the JSON of the result. Texts, from [`rules.mjs`](rules.mjs): DeepSeek Harness's instruction, tool description, result, and refusal after the result; Unsloth Studio's refusal of another tool while the tool is forced; Kilo Code's `Model did not produce structured output` as the error; LittleWhale's re-prompts.

Behaviors: `tool-captured`, `tool-invalid-args`, `after-recorded-refused`, `reprompted`, `no-output-error`, `tool-required-choice`, `response-format-sent`, `response-format-checked`, `live-json`.

## How it works

[`feature.mjs`](feature.mjs) mounts [`plugin.mjs`](plugin.mjs) in the lead's preset and, in the tool modes, adds `structured_output` to the lead's tool surface (compile's feature `tools`). The plugin registers the tool with the schema as its parameters, its instruction as a system prompt section, and a guard, as DeepSeek Harness's structured subagents do: a valid call records the result and ends the turn; invalid arguments are an error result the model reads. Around the lead's requests it sets request fields: `toolChoice: "required"` under `tool-required`, the tool forced after a re-prompt, and under `response-format` the JSON schema format on a request without tools, dropping the tools on a re-prompt (DECISIONS C20.1). When the turn stops it writes a `turnEnd` record with the result, or re-prompts, or ends the turn as an error.

## What it took from which project

DeepSeek Harness (MIT): packages/subagent/subagent/src/structured.ts. Kilo Code (MIT, commit 7c44bcc): the required tool choice and `StructuredOutputError`. Unsloth Studio (AGPL-3.0, commit 2453070): `response_format` and the forced-tool refusal of tool_loop_controller.py.

## Limits

- Only the lead's root session is asked; subagents answer as usual.
- Under `response-format` with tools, the first answer is free text and is checked when the turn stops.
