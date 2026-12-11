# date-time

## What it does

Tells an agent today's date, where its preset puts it:

- **First line of the system prompt** (Unsloth Studio): `The current date is 2026-12-10.` opens the system prompt; any such line already in the agent's prompt is removed, so there is one. At midnight the date section alone is sent again, after the history; the cached system message is unchanged.
- **Environment block** (Kilo Code): `  Today's date: Thu Dec 10 2026` inside the `<env>` block the environment-context feature writes, or in an `<env>` block of its own.
- **Clock messages** (DeepSeek Harness): before a step, a message with the time and the time elapsed since the model last read something, at most once per interval.
- **Off.**

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `datePlacement` (per agent) | select `system-first-line` \| `env-block` \| `clock-messages` \| `off` | `system-first-line` | `clock-messages` | `env-block` | `system-first-line` |
| `clockRefreshMinutes` (advanced; with `clock-messages`) | number 0–1440 | 10 | 10 | 10 | 10 |
| `timeZone` (advanced) | text, an IANA zone; empty for the machine's | empty | empty | empty | empty |

```js
options: { "date-time": { datePlacement: "system-first-line", clockRefreshMinutes: 10, timeZone: "Europe/Madrid" } }
```

A clock message, from [`rules.mjs`](rules.mjs):

```
Time sampled while preparing turn 2, step 1: 2026-12-10T12:11:00+00:00[UTC]
Browser time zone for this request: unavailable. Ask the user to clarify otherwise-unqualified dates and times.
Elapsed since the preceding model-visible message: 11m 0s.
```

A time zone that is not an IANA zone stops the harness from opening, naming the value.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted in each agent's preset. Under `system-first-line` it registers the `littlewhale:date` section (first in every section order) and, after the other `system-prompt/assemble` listeners, strips date lines from every other section. Under `env-block` it registers its own `<env>` block and, when the environment section holds one, moves the line into it. Under `clock-messages` it enters a user message in `agent/pre-step` when one is due, keeping per session when the model last had something new (from `session/event`) and when the last message went.

The clock is [`clock.mjs`](clock.mjs): the system clock, or, in tests, the time a file holds ([`e2e/clock.mjs`](e2e/clock.mjs) sets it and wraps a feature so its rows read it).

## What it took from which project

- **Unsloth Studio** (AGPL-3.0, commit 2453070): the date line and its pattern (`utils/current_date_prompt_settings.py`), and stripping other date lines.
- **Kilo Code** (MIT, commit 7c44bcc): `Today's date: ${new Date().toDateString()}` in `<env>` (`kilocode/system-prompt.ts`).
- **DeepSeek Harness:** the clock message's text, timestamp, duration, and refresh rule (`packages/context/time-context`), ported rather than mounted: its session projection is keyed once per node, and this feature is mounted per preset.

## Limits

- The engine has no browser, so a clock message always says the browser zone is unavailable.
- Clock-message state is kept in memory: after a node restart the first step of a session gets a clock message, with the elapsed time unavailable.
- Under `env-block` with no environment block, the date sits in an `<env>` block of its own.
