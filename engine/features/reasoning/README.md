# reasoning

## What it does

Whether a request asks the model to think when the agent model sets no effort, whether past thoughts are kept, a thinking budget that leaves the answer room in the window, and thoughts a model writes inside its answer's text moved to the reasoning.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `thinkingDefault` | select `provider`, `on`, `off`, `unsloth-families` | unsloth-families / provider / provider / unsloth-families |
| `preserveThinking` (advanced) | select `template`, `on`, `off` | template / template / template / off |
| `windowThinkingBudget` | toggle | on / off / off / on |
| `inlineThinkTags` | toggle | on / off / off / on |
| `thoughtOpenedByTemplate` (per agent; inert unless `inlineThinkTags`) | toggle | off in every preset |

```js
options: { reasoning: { thinkingDefault: "off", inlineThinkTags: true } }
```

- `thinkingDefault` sends `chat_template_kwargs.enable_thinking`; `unsloth-families` turns thinking off for Qwen3.5 and Qwen3.6 of 9B or less and on for larger ones, and sends nothing for other models. An effort on the agent's model wins.
- `preserveThinking` sends `chat_template_kwargs.preserve_thinking`; `template` sends nothing.
- `windowThinkingBudget` sends `thinking_budget_tokens` on providers no catalog describes: the room the prompt leaves (at most the output cap) minus a quarter of it, or half of it up to 1024 tokens when larger.
- `inlineThinkTags` moves a leading `<think>`, `<thinking>`, or `[THINK]` block into the reasoning; a thought never closed is all reasoning. Text that does not start with a tag is the answer and streams as it comes: the split holds back only what could still become a tag.
- `thoughtOpenedByTemplate` is for an agent whose chat template writes the opening tag itself: a request that thinks then streams as reasoning from its first character until a closing tag, and a thought never closed is all reasoning. Off is safe; on, a model that does not think would have its answer read as reasoning, so it never applies to a request with thinking off. The client gets the notice `The model wrote its thinking inside the answer's text; the gateway moved it to the reasoning.`

## How it works

[`rule.mjs`](rule.mjs) holds the rules. [`plugin.mjs`](plugin.mjs) sets the request fields `templateArguments`, `reasoning`, and `thoughtOpened` around every model call. [`transforms.mjs`](transforms.mjs) holds the gateway transforms: the window budget, which estimates the prompt at 4 characters a token, and the inline split, which holds back only text that may still be a tag.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): the small-Qwen thinking default and its size pattern, `cut_thought.window_budget`, `_text_outside_think`, and `prompt_opens_reasoning_channel`, which decides that a template opened the thought by reading the rendered prompt; a remote server does not show it, hence an option that is off. DeepSeek Harness and Kilo Code send the model's own effort only.

## Limits

- An effort is not clamped to the levels a model offers (Unsloth Studio's `_clamp_reasoning_effort_to_levels`). DeepSeek Harness refuses at start an effort its route lacks. A model the definition gives `efforts` declares those levels on a route the catalog does not describe, such as a custom route, which otherwise offers none; an effort outside them is still refused, not moved to the nearest.
- `preserveThinking: template` cannot read the server's template, so it sends nothing.
- The window budget room is capped at the request's output cap, which DeepSeek Harness always sets to the room it computes; Unsloth Studio keeps its own budget when the cap is below the room.
- `foreignReasoning` (another model's thoughts in history) is not offered: pi-ai drops them, which is the `drop` choice; `as-text` and `keep` would need DeepSeek Harness to rewrite the request.
