# offline-wait

## What it does

When a provider's host cannot be reached, the agent waits for it to come back instead of ending the turn: it probes the host every 3 seconds, sends the request again when the host answers, and ends the turn with the code `OFFLINE` when the wait runs out.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `offlineWait` | number 0–10080 min, or no limit; 0 does not wait | 0 / 0 / no limit / 0 |

```js
options: { "offline-wait": { offlineWait: 30 } }
```

The client gets notices: `The provider of qwen3-8b cannot be reached. Waiting for it to come back.`, then `The provider of qwen3-8b is back; the request is sent again.` or `The provider stayed unreachable for 30 min, so the turn ended.`

## How it works

[`rule.mjs`](rule.mjs) tells an unreachable host from other failures (the gateway's `could not be reached`, connection refused, reset, DNS failures). [`plugin.mjs`](plugin.mjs) listens on `agent/request-error` before the retry listeners and asks the gateway's probe (`/<token>/<route>/.littlewhale/probe`, [gateway](../../gateway/README.md#probe)), which opens a TCP connection to the provider's own host. A host that answers goes on to the retries. Otherwise the plugin writes `plugin:littlewhale/offline-wait` records (`offline`, then `restored` or `expired`) and polls; on `restored` it retries, and model-request-retry starts its counters over; on `expired` it throws `OFFLINE`. Stopping the agent ends the wait.

## What it took from which project

Kilo Code's offline status (`session/network.ts`: a TCP probe of the base URL, a 3-second poll, a 5-second probe time-out; MIT, commit 7c44bcc). DeepSeek Harness and Unsloth Studio have no offline state.

## Limits

- The probe runs after a failed request, not after 10 silent seconds of a stream as Kilo Code does; a host that dies mid-answer is caught by the stall time-out first.
- Kilo Code's probe of a public host, which tells "my network is down" from "the provider is down", is left out: it would contact a third party.
- The user cannot end the wait other than by stopping the agent.
