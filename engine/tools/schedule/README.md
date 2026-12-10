# schedule

## What it does

`schedule_create`, `schedule_edit`, `schedule_list`, and `schedule_view`: an agent schedules a prompt to reach its session later, once or on a recurrence, and lists, views, changes, pauses, or deletes the tasks. The engine keeps and delivers them; the [scheduling](../../features/scheduling/README.md) feature's options set the limits and how a delivered run goes.

## How to use it

Name the tools in an agent's `tools` and turn on the scheduling feature's `agentWakeups` for it; without it each tool is left out with the note `The tool schedule_create is not offered to <agent>: the harness does not let it schedule tasks (agentWakeups is off).`

```js
schedule_create({ title: "Check the build", prompt: "Check the build.", rrule: "DTSTART:20261211T090500Z\nRRULE:FREQ=DAILY;COUNT=1", target: "this_session" })
// → {"id":"sched-…","title":"Check the build",…,"scheduledAt":"2026-12-11T09:05:00.000Z","target":{"kind":"session","sessionId":"…"},"status":"active",…}
```

A raised or pulled-back time adds Kilo Code's notice after the JSON, such as `The requested time is under the 10-second minimum and was raised to it.` Errors are DeepSeek Harness's values, `{ code, message }`: `invalid_prompt`, `invalid_rule`, `invalid_time_zone`, `not_future`, `frequency_too_high`, `invalid_selector`, `subagent_session`, and Kilo Code's `too_many`; a task that does not exist is `{ id, code: "schedule_not_found" }`, an edit of a task that changed since `expectedUpdatedAt` is `schedule_conflict`.

| Tool | Classes |
|---|---|
| `schedule_create` | `valid`, `unavailable`, `invalid-arguments` (a rule that cannot be read), `boundary` (a subagent), `limits` (the per-session count), `live` |
| `schedule_list` | `valid`, `live` |
| `schedule_view` | `valid`, `failure` (no such task), `live` |
| `schedule_edit` | `valid`, `invalid-arguments` (an update without fields), `failure` (a second delete), `live` |

## How it works

DeepSeek Harness's own `tool-schedule` needs its Host's schedule service, which the engine does not run. The family's [`plugin.mjs`](plugin.mjs) registers the four tools with DeepSeek Harness's descriptions and parameters, read from the library (`tools/vendor/deepseek-harness/schedule/`, `prompts/vendor/deepseek-harness/tools/`), and sends each call to the engine's host as the bridge request `schedule` with the calling session and the agent's limits ([`host/schedules.mjs`](../../host/schedules.mjs)). A call from a subagent is refused before it reaches the host.

## What it took from which project

DeepSeek Harness (MIT): the tools, their parameters and descriptions, their result fields and error codes. Kilo Code's `schedule_wakeup`, `cancel_wakeup`, and `cron_*` are merged into them (engine/docs/provenance.md); their limits and texts are the scheduling feature's.

## Limits

- Tasks belong to the engine: `schedule_list` lists the tasks of every session of the engine, as DeepSeek Harness lists its Host's.
- `scheduledAtLocal` is not given; `scheduledAt` is UTC.
