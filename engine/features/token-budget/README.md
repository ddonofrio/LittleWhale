# token-budget

## What it does

Measures every agent's prompt before each request and says how much of the model's window the prompt may use. The window is the model's declared context window; the reply's share (the reserve) is the model's output limit, capped in tokens and as a share of the window; the prompt budget is what is left. The measurement starts from the provider's own usage of the request before, when that request went to the same model with the same tools and nothing was compacted since, and adds an estimate of what was added after; otherwise it is a full estimate. Every request is recorded with its window, reserve, budget, and measurement. The compaction features read all of this; on its own the feature changes no request.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `tokenEstimator` | select, per agent | `plain`: four characters a token; `padded`: plain plus 30%; `dense`: CJK and other dense scripts one character a token | dense | plain | padded | dense |
| `reserveMaxTokens` | number, per agent | 0 to 1,000,000, or no limit: the most tokens kept for the reply | no limit | no limit | 20000 | no limit |
| `reserveMaxPercent` | slider, per agent | 0 to 100%: the most of the window kept for the reply | 25 | 100 | 100 | 25 |
| `assumedContextWindow` | number, per agent | 1024 to 10,000,000, or no limit: the window of a model that declares none | 8192 | no limit | no limit | 32768 |

Behaviors: `estimators-price`, `anchored-on-usage`, `route-change-drops-anchor`, `reserve-and-budget`, `image-price`, `unknown-window`, `request-recorded`.

A model with no declared window and no assumed one is measured but never compacted; the user is told once, with a notice, and the session records `window-unknown`.

## How it works

[plugin.mjs](plugin.mjs), at the root, provides `littlewhaleTokenBudget`: `limits(agent)` (window, reserve, budget; [budget.mjs](budget.mjs) `limitsOf`), `measure(agent, { entering })` (the surface priced node by node, anchored on usage when [budget.mjs](budget.mjs) `anchorHolds`), `price(agent, messages)` ([estimate.mjs](estimate.mjs)), and `addition(pricer)`, through which another feature prices what it adds to a request when it is built (an acknowledgement, a carried-forward block, a placeholder).

`reply(agent, request?, signal?)` is the reply's share, for the `output-token-cap` feature, which sets the reply's `max_tokens` on the wire: `{ window, reserve, measured, room }`, where `reserve` is what the budget keeps for the reply and `room` is the window less the prompt ([budget.mjs](budget.mjs) `roomOf`; null when the window is unknown, never below 0). Given an `llm/stream` request (provider, model, messages, tools), the prompt is that request, measured as it leaves, as the request record measures it; without one, it is the agent's next prompt on its current model.

It indexes the session log as events arrive ([log.mjs](log.mjs)) and records each request as `plugin:littlewhale/token-budget` `{ kind: "request" }` around `llm/stream`. Options are per agent through the agent's preset ([agents.mjs](agents.mjs)).

A model of a provider with no catalog (its route is LittleWhale's own, `lw-<provider>`) and no `contextWindow` in the definition gets a default window of 100,000 from DeepSeek Harness; the feature treats it as unknown instead ([feature.mjs](feature.mjs) `undeclaredModels`).

## What it took from which project

The reserve is DeepSeek Harness's (MIT) reply share and Kilo Code's (MIT, commit 7c44bcc) `reserved` cap of 20,000 tokens; the 25% cap and the dense estimator are Unsloth Studio's (AGPL-3.0, commit 2453070) `CHARS_PER_TOKEN` and CJK handling; padded is Kilo Code's 1.3 padding; an image is priced at 1024 tokens as Unsloth Studio does, and an offloaded one (`offloaded: true`, sent as a line of text) at 64. Anchoring on the provider's usage is DeepSeek Harness's compaction accounting.

## Limits

- Estimates, not a tokenizer: the provider's count can differ by tens of percent, most for code and non-Latin text. The anchor on usage removes most of the error after the first request.
- pi-ai, inside DeepSeek Harness, lowers every request's reply limit to `window − its own estimate − 4096` (at least 1). On a small window this leaves the reply far less room than the reserve says; this feature does not change it: `output-token-cap` sets `max_tokens` on the wire from `reply`.
