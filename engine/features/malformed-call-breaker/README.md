# malformed-call-breaker

## What it does

Ends a turn when the model keeps sending invalid arguments: after a set number of invalid-argument results in a row, the next step does not start and the turn ends with an error naming the tool, instead of burning tokens on the same mistake.

## How to use it

| Option | Kind | Presets (littlewhale / deepseek / kilo / unsloth) |
|---|---|---|
| `malformedCallLimit` | number 1–100, or no limit | 3 / no limit / 3 / no limit |

```js
options: { "malformed-call-breaker": { malformedCallLimit: 3 } }
```

- A result counts when its error code is `INVALID_ARGS`: DeepSeek Harness's schema violations and the arguments tool-call-repair could not read.
- A success or any other error (an unknown tool, a refusal) starts the count over, and so does a new turn.
- The turn ends with code `MALFORMED_TOOL_CALLS` and Kilo Code's text: `Stopped after 3 consecutive invalid-argument failures for the "read" tool. …`

## How it works

`plugin.mjs` keeps a run per session: `tools/result` updates it from each top-level call's result (`rule.mjs`), and `agent/pre-step` resets it at a new turn and throws an `LlmError` with the breaker's text when the run reached the limit, which ends the turn before the next request.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): `packages/opencode/src/kilocode/session/processor.ts` (`malformedToolGuard`, `malformedToolFailure`), with the fixed 3 made an option. DeepSeek Harness and Unsloth Studio have no breaker, hence no limit in their presets.

## Limits

- The run counts results, not steps: three invalid calls in one step trip it at once.
- Calls made by subagents count in their own sessions only.
