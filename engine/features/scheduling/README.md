# scheduling

## What it does

Tasks an agent schedules for its session with the [schedule](../../tools/schedule/README.md) family's tools: one-time wakeups and recurring tasks, which the engine keeps in its home and delivers when due, even after the node or the engine was closed. A delivery is an unattended turn: nobody is present to answer questions, and the run may have a time limit and fewer tools.

## How to use it

| Option | Kind | Effect | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `agentWakeups` | toggle, per agent | The agent is offered the schedule tools | off | on | on | off |
| `maxWakeupsPerSession` | 1–100, or no limit, advanced | Active tasks one session may hold; one more is `too_many` | 10 | no limit | 10 | no limit |
| `wakeupHorizonDays` | 1–366, or no limit, advanced | A one-time task later than this is pulled back to it; a recurring task ends after it | 7 | no limit | 7 | no limit |
| `minWakeupSeconds` | 1–3600, advanced | A one-time task sooner than this is raised to it; recurring occurrences are at least this far apart, and never less than 60 seconds | 10 | 1 | 10 | 1 |
| `missedOccurrences` | `skip` \| `latest` \| `all` | What a recurring task owes for occurrences nobody could take (the engine was down, or a run was still going). A one-time task is always delivered | latest | latest | skip | skip |
| `unattendedRunTimeoutSeconds` | 60–86 400, or no limit | A run longer than this is stopped and recorded as `timeout` | 1200 | no limit | no limit | 1200 |
| `unattendedTools` | `all` \| `read-only-web-mcp` | A run's tools: the agent's, or only `web_search`, `web_fetch`, and `mcp__*` | all | all | all | read-only-web-mcp |
| `unattendedNotice` | toggle | The run's message is Kilo Code's `[scheduled wakeup] <prompt>` (or `[scheduled cron task]`) with "(No user is present. You scheduled this wakeup yourself as <id>, due <time>.)"; off, the prompt alone | on | off | on | on |

The limits are applied when a task is created and travel with it; the run's limit and notice are those of the agent that created it.

The engine's side ([api.md](../../docs/api.md#schedules)): `engine.schedules()` lists every task, `engine.cancelSchedule(id)` removes one, and `engine.on("schedule-due", …)` tells the client of an occurrence that no open node can take, so that it may open the session; `engine.on("schedule-run", …)` reports each run's end. A client that takes no deliveries for now (a paused run) holds them with `node.holdSchedules(true)`: what comes due for the node's session waits, unannounced, and `node.holdSchedules(false)` delivers it. `createEngine({ clock })` gives the engine the clock that times the tasks; tests give it [`clock.mjs`](clock.mjs)'s `manualClock`.

Behaviors: `min-raised`, `too-many`, `fires-message`, `busy-waits`, `closed-node-event`, `client-hold`, `restart-future`, `restart-overdue`, `missed-policy`, `run-timeout`, `run-tools`, `no-questions`, `delete-idempotent`, `client-cancel` (see [`feature.mjs`](feature.mjs)).

## How it works

The engine's host keeps the tasks ([`host/schedules.mjs`](../../host/schedules.mjs)): a node's runtime ends with the node, so the store, the timers, and the decision of where to deliver live with the engine (DECISIONS C16). The file is `<home>/schedules.json`. When a task is due and an open node holds its session, the host sends that node the command `scheduling-fire`; otherwise it emits `schedule-due` and keeps the occurrence until a node holding the session opens. A task for `new` or `new_once` sessions is handed to the client with `schedule-due` (with `session: null`), which opens the session. One run of a task is delivered at a time: the next waits for the runtime's `schedule-done`, and a run past its limit is stopped through the bridge's `stop`.

[`rules.mjs`](rules.mjs) holds the timing (`firstFiring`, `missedOccurrences`, `queueOccurrence`), the firing's text, and what an unattended run keeps. Recurrences are RFC 5545 rules read by DeepSeek Harness's `dsh-util-time`.

[`plugin.mjs`](plugin.mjs), at the root, answers `scheduling-fire` by putting the message in the agent's queue as a turn of its own (`agent.followup`), follows the turn that takes it up, refuses `ask_user_question` in it and, under `read-only-web-mcp`, other tools; marks its requests with a field that [`transforms.mjs`](transforms.mjs)'s gateway transform reads to drop the other tools from the request; and sends `schedule-done` when the turn ends.

## What it took from which project

- DeepSeek Harness (MIT): the tools, their RRULE input and results, the error codes, that the latest missed occurrence is delivered, that one delivery runs at a time, and the RRULE parser.
- Kilo Code (MIT, commit 7c44bcc): the minimum, the horizon and its clamp notices, the limit of tasks per session (`TooMany`), the wakeup and cron texts, overdue one-time tasks firing at start, skipped missed windows.
- Unsloth Studio (AGPL-3.0, commit 2453070): the run time limit and the web-and-MCP tools of a scheduled run.

## Limits

- A delivery's message has the source `littlewhale-scheduling`, not the user's; DeepSeek Harness's goal tools do not take it for a human's request.
- The engine does not open a node by itself: a task due while no node holds its session waits until the client opens it.
- Unsloth Studio's yielding to interactive use and its system text for scheduled runs are not reproduced.
- Approvals in an unattended run follow the node's client and permission rules like any other turn.
