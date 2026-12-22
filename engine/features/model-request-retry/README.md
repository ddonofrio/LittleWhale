# model-request-retry

## What it does

What happens when a model request fails. A transient failure (a rate limit, a server error, a broken connection, a time-out, or a message such as "overloaded" or "try again later") is tried again after a growing wait, or after the wait the provider asked for. A request that still fails, or fails in a way no retry cures, is handed to the agent's next model when the definition lists one; otherwise the turn ends with the error. It replaces DeepSeek Harness's own `llm-retry` row, which the baseline turns off.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `modelRetries` | number 0–100, or no limit: retries per model per step | 4 / 5 / 5 / 0 |
| `retryInitialDelayMs` (advanced) | number 100–60000: the first wait; each later one doubles | 1000 / 500 / 2000 / 1000 |
| `retryMaxDelayMs` (advanced) | number 1000–600000: the longest wait | 30000 / 10000 / 30000 / 30000 |
| `retryAfterMaxMs` (advanced) | number 0–86400000, or no limit: the longest `Retry-After` waited for; a longer one gives up | 60000 / 10000 / no limit / 60000 |
| `retryBadRequest` | toggle: retry an HTTP 400 twice, one second apart | off / on / off / off |
| `retryAfterOutput` | toggle: retry a request that failed after writing text or a tool call | on / on / off / off |
| `retryJitter` (advanced) | slider 0–100 %: random variation of each wait | 10 / 10 / 25 / 10 |

```js
options: { "model-request-retry": { modelRetries: 2, retryBadRequest: true } }
```

An agent's models are a list (`agents[].models` in the definition): the first answers, and when it gives up the next one takes over the same step and the steps after, with its own retries. The client gets a notice: `lead failed (the request was retried 4 times); backup takes over.`

A context overflow is never retried here: it goes on to the compaction features. A refused key or spent quota is never retried. A failure that says the provider is not serving now (stopping, starting, loading its model, with no model loaded, or a 502, 503 or 504 that does not say it is busy) is transient whatever its status, an HTTP 400 "No model loaded" included; with [offline-wait](../offline-wait/README.md) on, that feature waits for it before the retries see it.

A request a part of the engine makes on the side ([`side-request.mjs`](../../runtime/side-request.mjs)), such as a planner's review or a summary, is retried by the same rule and options, with counters of its own. No other model takes it over: when it gives up, whoever asked gets the failure.

## How it works

[`rule.mjs`](rule.mjs) decides, as a plain function of the failure, the retries the model had in this step, whether the answer had already written output, and the options: `retry` after a wait, `pass` (an overflow), or `give-up`. Whether a failure says the provider is not serving now is offline-wait's `notServing`, imported so that one definition serves both features. The wait is the provider's `Retry-After` (DeepSeek Harness's `providerRetryAfterMs`, else the delay an OpenAI-style message names, "try again in 2s"), else `initial · 2^(n-1)` at most the longest wait, with symmetric jitter.

[`plugin.mjs`](plugin.mjs) listens on `agent/request-error`, and on `littlewhale/side-request-error` for requests made on the side, whose records say `who` asked; it is the one place that owns the policy. Each retry is a `plugin:littlewhale/model-request-retry` record (`kind: "retry"`, with the attempt, the wait, and the failure) written before the wait, which stopping the agent cancels. Giving up is a `give-up` record; a takeover is a `takeover` record, a notice, and `agent.model.select(next)`. Because DeepSeek Harness fixes a step's model before it starts, the retry of the current step is sent to the next model from an `llm/stream` listener. Counters are per session, per model, and per step, and start over when the offline-wait feature reports the provider back. [`../provider-connections/agent-models.mjs`](../provider-connections/agent-models.mjs) maps each agent's preset to its models.

## What it took from which project

The presets reproduce DeepSeek Harness's `llm-retry` (5 retries, 500 ms to 10 s, 10 % jitter, a `Retry-After` above the longest wait ends retrying, HTTP 400 retried twice a second apart) and Kilo Code's `session/retry.ts` (5 retries, 2 s doubling to 30 s, 25 % jitter, `Retry-After` honored without a cap, no retry after output: "Response interrupted after output"). Kilo Code's retryable message patterns are ported (MIT, commit 7c44bcc). Unsloth Studio does not retry.

## Limits

- The pi-ai adapter does not read the `Retry-After` header, so on its routes only a delay written in the error message is honored.
- The `assistant/message` of the step another model took over names the first model as its source; the takeover record says which model answered.
- Failover moves to the next model for the rest of the session's turns; it does not return to the first model.
