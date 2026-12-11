# untrusted-content

## What it does

Text a model reads from sources it should not obey — files, web pages, tool output, a user's paste — can hold a chat template's special-token-shaped markers (`<|im_start|>`, `<|eot_id|>`, `<tool_call>`, `[INST]`, …). Once the server renders the prompt, those could end the model's turn, forge a system message, or open a tool call. This feature puts one space after each marker's first character before the request leaves, so it no longer reads as a token and stays readable.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `neutralizeControlMarkup` (per agent) | toggle | on / off / off / on |

```js
options: { "untrusted-content": { neutralizeControlMarkup: true } }
```

- System, user, and tool text, every reasoning field, and names lose every marker of the families Unsloth Studio knows (ChatML, Llama 3, Gemma, Mistral, Qwen tool XML, DeepSeek, Kimi, MiniMax, GLM, Cohere, Phi, …).
- The assistant's own text and its calls' arguments lose only turn boundaries, so its thoughts and tool-call markup replay as written.
- The session log keeps the original text; only what the model reads changes.

## How it works

`markup.mjs` holds the two patterns and the rewrite of Chat Completions messages. `transforms.mjs` is a gateway request transform that rewrites the messages. `plugin.mjs`, at the root, tells the gateway on every `llm/stream` whether the calling agent has the option on (the request field `neutralizeControlMarkup`); a request no agent labels follows the node's value.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): `studio/backend/core/inference/chat_template_helpers.py` (`_CONTROL_MARKUP`, `_TURN_BOUNDARY_MARKUP`, `neutralize_control_markup_in_messages`), ported as written. DeepSeek Harness and Kilo Code send text as it is, hence off in their presets.

## Limits

- Only Chat Completions requests are rewritten.
- Markers of a template family the patterns do not know pass through.
- Labeling data in a roster or a delegation brief as data (G3 F9's third behavior) belongs to those features, not this one.
