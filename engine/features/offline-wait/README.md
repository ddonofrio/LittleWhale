# offline-wait

## What it does

When a provider is away, the agent waits for it to come back instead of ending the turn. A provider is away in two ways:

- **Its host cannot be reached.** The agent probes the host every 3 seconds and sends the request again when the host answers.
- **Its host answers that it is not serving now**: it is stopping, starting, loading its model, has no model loaded, has lost its model server, or a gateway in front of it answers 502, 503 or 504. This is a local model server restarting behind a front that stays up. The host already answers, so only the request itself can prove that it serves again: the agent sends the request again after 3 seconds, then after twice as long each time, up to 30 seconds between sends.

A restart passes through several answers (shutting down, then a lost model server, then no model loaded, sometimes a refused connection in between). From the first away failure of a request to the request going through is one wait, whichever way the provider was away at each step. The turn ends with the code `OFFLINE` when the wait runs out. A provider that serves but is busy (429, 529, "overloaded", rate limits) is not away: its failures stay with the [retries](../model-request-retry/README.md).

**Every model request of a run waits so**, whoever makes it: an agent, or a part of the engine that asks a model on the side ([`side-request.mjs`](../../runtime/side-request.mjs)), such as a [planner](../smart-planner/README.md)'s review, a compaction's summary, an agent's decision on its subagent's call, a digest, a title, a research. Whoever asked on the side gets its answer late and does not know of the outage. Only when the wait is off or has run out does it get the failure.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `offlineWait` | number 0–10080 min, or no limit; 0 does not wait | 0 / 0 / no limit / 0 |

```js
options: { "offline-wait": { offlineWait: 30 } }
```

The person is told of an outage, not of each request: one notice when the first request starts to wait for a provider, and one when the first of those waiting goes through, which sends the others' requests at once. The notices are `The provider of qwen3-8b cannot be reached. Waiting for it to come back.` or `The provider of qwen3-8b answers that it is not serving now. Waiting for it to serve again.`, then `The provider of qwen3-8b is back.` or, for each whose wait ran out, `The provider was away for 30 min, so the turn ended.` and `The provider was away for 30 min, so the request of the planner of coder-1 was given up.`

With the wait off (`offlineWait` 0) nothing waits; a failure that says the provider is not serving now is still one a retry cures, so model-request-retry classes it as transient, even as an HTTP 400 such as "No model loaded".

## How it works

[`rule.mjs`](rule.mjs) tells the two ways apart from other failures. `awayWay` answers `unreachable` for a failure whose message says the host could not be reached (`UNREACHABLE`: the gateway's `could not be reached`, connection refused, reset, DNS failures), `not-serving` for one that `notServing` accepts, and null otherwise. `notServing` accepts a status of `AWAY_STATUSES` (502, 503, 504) or a message of `NOT_SERVING_PATTERNS` (shutting down, restarting, starting up, not ready; loading a model, still loading, still indexing, but not "error loading model"; no model loaded; lost connection to the model server), whatever the failure's code, unless the failure says the provider is busy (`BUSY_STATUSES` 429 and 529, or `BUSY`: overloaded, rate limit, too many requests, at capacity, busy, resource exhausted, quota) or is one the gateway answered itself (`GATEWAY_OWN`, its `littlewhale_…` codes: its time-outs belong to [stream-timeouts](../stream-timeouts/README.md)). model-request-retry imports `notServing` for its own classing, so one definition decides both what is waited for and what is retried. `resendDelayMs` gives the wait before each send to a host that answers.

[`waits.mjs`](waits.mjs) holds the waits, apart from the runtime; [`plugin.mjs`](plugin.mjs) brings it the failures, from `agent/request-error` and from `littlewhale/side-request-error`, on both before the retry listeners. For an unreachable host it asks the gateway's probe (`/<token>/<route>/.littlewhale/probe`, [gateway](../../gateway/README.md#probe)), which opens a TCP connection to the provider's own host; a host that answers the first probe goes on to the retries. Otherwise, or for a host that is not serving, it starts a wait for the requester, the agent's session or the side request: it writes a `plugin:littlewhale/offline-wait` record `offline` in the session's log (with `way`, `reason`, and `who` waits; an agent's has its `turn` and `step`, a side request's its id as `request`), and a notice when no other waits for that provider, then polls the probe or waits `resendDelayMs`, and answers `retry`. While each resend fails again in either way, the same wait goes on, its limit counted from its start. A request went through when its `agent/assistant-stream` attempt ends committed as an `assistant/message`, or its side request ends answered: the plugin then writes `restored` and drops the wait. A failure that is not away also ends the wait with `restored`, and goes on to the retries; model-request-retry starts its counters over on `restored`. When the limit runs out it writes `expired` and throws `OFFLINE`, or gives a side request that failure. A turn's end drops the session's wait; stopping the agent ends it, and the wait of what was asked for it.

## What it took from which project

Kilo Code's offline status (`session/network.ts`: a TCP probe of the base URL, a 3-second poll, a 5-second probe time-out; MIT, commit 7c44bcc). DeepSeek Harness and Unsloth Studio have no offline state; DeepSeek Harness's and Kilo Code's retries treat a 502 or 503 as a failure to retry a few times. The not-serving words were checked against the wording of llama.cpp's server (503 "Loading model"), LM Studio ("No models loaded"), and Unsloth Studio (`studio/backend/routes/inference.py`: "Lost connection to the model server", "No model loaded", "A preview is loading a model", "still indexing its local models"; and "is shutting down").

## Limits

- The probe runs after a failed request, not after 10 silent seconds of a stream as Kilo Code does; a host that dies mid-answer is caught by the stall time-out first.
- Kilo Code's probe of a public host, which tells "my network is down" from "the provider is down", is left out: it would contact a third party.
- A remote provider that answers 502, 503 or 504 for long is waited for as one that is away, asked at most every 30 seconds; the agent's next model does not take over while the wait lasts.
- The user cannot end the wait other than by stopping the agent.
