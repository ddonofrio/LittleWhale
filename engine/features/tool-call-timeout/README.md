# tool-call-timeout

## What it does

Bounds how long one tool call may run. When the limit passes, the call's signal aborts, the tool stops, and the model reads an error result saying the call timed out; the turn goes on.

## How to use it

One option, `toolTimeout` (number, seconds, 1 to 86400, or no limit):

| Preset | Value |
|---|---|
| `littlewhale` | 300 |
| `unsloth` | 300 |
| `deepseek` | no limit |
| `kilo` | no limit |

```js
options: { "tool-call-timeout": { toolTimeout: 120 } }
```

A call may run the smaller of `toolTimeout` and the tool's own declared `timeoutMs`; with no limit, only a tool that declares one is bounded. The model reads DeepSeek Harness's result, an error with the code `TOOL_TIMEOUT` ([`rule.mjs`](rule.mjs)):

```
Error: tool call timed out after 300000ms
```

Behaviors: `times-out` (a call past the limit returns that error and the turn goes on), `tool-limit-applies` (a shorter limit the tool declares wins), `no-limit-runs-on` (with no limit, a tool that declares none runs until it returns), `delegated-work-unlimited` (a subagent launch or continuation is never timed out), `outage-not-counted` (the time a call waits for the provider of a model it asked is not its time), `cancel-is-aborted` (a call the user stops is `ABORTED`, not `TOOL_TIMEOUT`).

The limit is for a call's own work, such as a command. A [subagent](../subagents/README.md) launch or continuation lasts as long as another agent's work, which has no time limit, so it says so through the service this feature provides, `littlewhaleToolTimeout`: `delegates(exec)` takes the limit off that call, whether the subagent runs or waits for a free place. `exec` is the call's execution, as the tool's body receives it. Without a limit, or without this feature, it does nothing. It is only for a call that waits for another agent; it is not a way for a tool to get more time.

A call that asks a model, such as `task_change_request`, may find its provider away. The time it waits for it is not its own: the call's clock stands still between `littlewhale/side-request-wait`'s two events ([`side-request.mjs`](../../runtime/side-request.mjs)), found by the signal the call passed on, and goes on from where it was.

Nor has a shell command a limit, or a `job_output` that waits for one, while [long-commands](../long-commands/README.md) is on: those calls give the turn back by themselves, and stopping one would stop its command. `compile` names them to the plugin (`unlimited`).

## How it works

[`plugin.mjs`](plugin.mjs) is mounted at the root and joins `tools/execute` for every agent. For each call it reads the tool's definition (`ctx.tools.get`), computes the budget with [`rule.mjs`](rule.mjs), and arms the call's clock (`callClock`): a timer that aborts the call's signal with DeepSeek Harness's `TimeoutReason` (`util/timeout`) under the code `TOOL_TIMEOUT`, fused with the caller's signal as DeepSeek Harness's `deadline` fuses them, but one whose limit can be lifted, which `deadline`'s cannot. It puts that signal on the call while the tool runs, keeps the clock by the call's execution for `delegates`, and restores the caller's signal afterwards. When the clock's own timer fired (`timeoutOf` with that code), it replaces whatever the tool returned with the error result; a caller's cancel, or another deadline that fired first, leaves the tool's own outcome. An error result is not re-rendered by the pipeline, so the model reads it as written. DeepSeek Harness's `timeout-policy` row stays off ([`compile/baseline.mjs`](../../compile/baseline.mjs)): this plugin does its job, for every tool.

The end-to-end tests use a test family ([`e2e/fixture-plugin.mjs`](e2e/fixture-plugin.mjs)) whose `nap` tool sleeps on demand and whose `short_nap` declares a 300 ms limit of its own.

## What it took from which project

The wrapper, the message, and the code `TOOL_TIMEOUT` follow DeepSeek Harness's `packages/guard/timeout-policy/src/index.ts` (MIT), with the budget widened to every tool. Unsloth Studio's `tool_call_timeout` (300 s by default) gives the `unsloth` and `littlewhale` values; Kilo Code has no loop-wide limit.

## Limits

- A tool that ignores its signal is not stopped: the limit only tells it to stop, and its result is replaced once it returns. Unsloth Studio's 10-second heartbeat to the client is not reproduced.
- The `workflow` and `ralph` tools run their children through DeepSeek Harness, not through the subagents feature, so their calls keep the limit.
- The message counts milliseconds, as DeepSeek Harness's does, though the option is in seconds.
