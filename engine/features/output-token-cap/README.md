# output-token-cap

## What it does

Sets each reply's token limit (`max_tokens` on the wire) for every request an agent's loop makes, in place of DeepSeek Harness's adapter, which caps a reply at the window less its own estimate less 4096 tokens and so starves replies on the small windows LittleWhale is made for.

## How to use it

One option, `maxOutputTokens` (number, 256 to 1,000,000, or `null` for no limit):

| Preset | Value |
|---|---|
| `littlewhale` | 8192 |
| `deepseek` | no limit |
| `kilo` | 32000 |
| `unsloth` | 8192 |

```js
options: { "output-token-cap": { maxOutputTokens: 4096 } }
```

The cap is the smallest of the option, the model's output limit (the definition's `maxOutput`, else the model catalog's), and the room the prompt leaves in the window; never less than 1.

With no limit, a request to a provider no catalog describes, such as a local server, carries no limit at all: neither the adapter's nor the one the server's listing declares, so the server writes until the model ends or its window is full. A model of a catalog's provider is still sent its declared output limit (within the room), since such an API gives a request without one a lower default of its own.

Behaviors: `option-caps`, `model-limit-lower`, `no-limit-sends-none` (no limit, on a provider without a catalog), `model-limit-choice` (no limit, on a catalog's provider), `room-lower` (a long prompt in a small window lowers the cap).

## How it works

[`rule.mjs`](rule.mjs) computes the cap and estimates the room. [`plugin.mjs`](plugin.mjs) wraps `llm/stream` for requests without a purpose, reads the model's limits ([`models.mjs`](models.mjs)), and takes the room from the token-budget feature's `littlewhaleTokenBudget.reply` when it is mounted, else estimates it against the declared window with the plain estimator. It sets the request field `maxTokens`, which the gateway's request-fields transform writes over the adapter's value, in `max_tokens` or `max_completion_tokens`, whichever the adapter wrote; `null` removes it. It provides `littlewhaleOutputTokenCap.last(session)`, the cap of a session's latest request, and `isRoom(session)`, whether that cap was only the room the prompt left, lower than any limit of the reply's own; output-cut-recovery reads both.

## What it took from which project

Kilo Code's rule (MIT, commit 7c44bcc): the smaller of the model's output limit and 32000. Unsloth Studio's Max Tokens, 8192 in its interface. DeepSeek Harness writes the model's default limit, which this feature replaces or removes.

## Limits

- Requests with a purpose (titles, summaries) keep the adapter's limit.
- On a LittleWhale route with no catalog and no declared window, the room is unknown and only the option and the model's limit apply.
- On a format the gateway does not rewrite (Anthropic Messages, Google), no limit leaves the adapter's, which the format may require.
