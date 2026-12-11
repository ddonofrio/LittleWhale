# tool-call-parallelism

## What it does

Decides how the tool calls of one step run. Calls whose tool declares itself safe beside others (`read`, `read_image`, `glob`, `grep`) overlap, up to a limit per agent; every other call (a write, an edit, a command) runs alone; results always reach the model in the order it wrote the calls. With `oneCallPerStep`, only the first call of a step runs.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `maxParallelToolCalls` | number 1–64, per agent | 4 | 10 | 64 | 1 |
| `oneCallPerStep` | toggle, per agent | off | off | off | off |

```js
options: { "tool-call-parallelism": { maxParallelToolCalls: 4 } },
agentOptions: { tiny: { "tool-call-parallelism": { oneCallPerStep: true } } }
```

A call skipped under `oneCallPerStep` gets, as its result (from [`rule.mjs`](rule.mjs)):

`Error: 1 more tool call(s) in this batch were not executed because at most 1 tool calls run per turn: write {"file_path":"w.txt","content":"no"}. Call them again if you still need their results, and do not describe results you did not receive.`

Behaviors: `safe-calls-overlap`, `exclusive-runs-alone`, `results-in-call-order`, `first-call-only`.

## How it works

The scheduling is DeepSeek Harness's (`executeToolBatch`: exclusive calls are barriers, concurrency-safe calls share a rolling pool, results commit in model order). `compile` gives each agent's tool executor (`littlewhale-tool-surface`) the setting `maxParallel`; the executor replaces the limit the agent loop passes with every batch (the root `agent-loop` row's `maxParallelToolCalls`) by the agent's, so two agents of one node may differ. A program's nested calls (tool-presentation `ptc`) keep DeepSeek Harness's own limit of 10.

With `oneCallPerStep` on for some agent, the root plugin [`plugin.mjs`](plugin.mjs) joins `tools/pre-execute`: for an agent whose preset has it on, a call that is not the first tool call of the step's assistant message is denied with the note above. A program's nested calls are not the rule's.

## What it took from which project

- DeepSeek Harness: the scheduler and its default of 10 (MIT).
- Unsloth Studio: calls in turn (`unsloth` is 1), `disable_parallel_tool_use`, and the over-cap note of `tool_call_limit_nudge` in `studio/backend/core/inference/tool_loop_controller.py` (commit 2453070, AGPL-3.0), ported to `rule.mjs`. Studio drops the extra calls silently when it cuts to one; the engine gives each its note so every call stays paired with a result.
- Kilo Code runs every call of a step at once (`kilo` is 64); the engine keeps DeepSeek Harness's rule that an exclusive call runs alone (DECISIONS C4.1), which changes only timing.

## Limits

- Unsloth Studio's four-way prefetch of web reads is not reproduced; at 1 every call runs in turn.
- The skipped-call note says "per turn", as Studio's does, where the engine means one step.
