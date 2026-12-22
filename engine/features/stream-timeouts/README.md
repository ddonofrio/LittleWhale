# stream-timeouts

## What it does

How long the engine waits for a model's answer to start, and how long an answer that started may go silent. Both limits are kept by the gateway; a stalled answer is tried again a set number of times.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `firstTokenTimeout` | number 1–604800 s, or no limit | 1200 / no limit / 300 / 1200 |
| `stallTimeout` | number 1–3600 s, or no limit | 120 / 300 / no limit / 120 |
| `stallRetries` | number 0–100, or no limit: inert when `stallTimeout` has no limit | 2 / no limit / 5 / 0 |

```js
options: { "stream-timeouts": { firstTokenTimeout: 600, stallTimeout: 60, stallRetries: 1 } }
```

A request with no first byte within `firstTokenTimeout` fails as the gateway's 504 (`The provider did not start answering within … ms`), which the request retries handle. An answer silent for `stallTimeout` fails as stalled (`The provider's answer stopped for more than … ms`) and is retried here.

## How it works

`compile` returns `timeouts`, which compile hands to the host and the host to the gateway (`access.setTimeouts`); the runtime routes' own timers are then set to their maximum so the gateway's decide. [`rule.mjs`](rule.mjs) converts the options and recognizes a stall: the gateway's idle text, or DeepSeek Harness's `STREAM_IDLE_TIMEOUT`. [`plugin.mjs`](plugin.mjs) listens on `agent/request-error` before the other listeners: a stall is retried until `stallRetries` stalls of the step were retried, then the turn ends. A stalled answer to a request made on the side ([`side-request.mjs`](../../runtime/side-request.mjs)) is retried by the same limit, counted for that request, and its records say `who` asked. Each decision is a `plugin:littlewhale/stream-timeouts` record. Other failures go on to model-request-retry.

## What it took from which project

DeepSeek Harness's route `streamIdleTimeoutMs` (300 s, idle failures always retried); Kilo Code's provider `timeout` (300 s to the first byte) and unset `chunkTimeout`; Unsloth Studio's 20-minute first-token and 120-second stall time-outs.

## Limits

- DeepSeek Harness labels the gateway's first-byte 504 `SERVER`, not `TIMEOUT`; it is retried as a server error.
- The stall retries wait no backoff between tries.
