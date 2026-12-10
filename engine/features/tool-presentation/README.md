# tool-presentation

## What it does

Decides how an agent's model reaches its tools: directly, seeing each tool's schema (`native`), or through programs (`ptc`, DeepSeek Harness's programmatic tool calling), where the model is offered only `run_code` and writes a TypeScript program that calls its tools as `await tools.<id>(args)`, several in one step.

## How to use it

One option, `toolPresentation` (select, per agent):

| Choice | Effect | Preset |
|---|---|---|
| `native` | The model sees and calls each of its tools | every preset |
| `ptc` | The model sees only `run_code`; the system prompt declares the agent's tools as the program's SDK | none |

```js
options: { "tool-presentation": { toolPresentation: "native" } },
agentOptions: { coder: { "tool-presentation": { toolPresentation: "ptc" } } }
```

Under `ptc` the system prompt carries DeepSeek Harness's sections: `` `run_code` is the only tool you can call directly — a tool call naming any other tool fails. Reach every tool the SDK declares below from inside the program. `` and the generated SDK (`interface ToolArgsMap { … }`). A direct call to another tool gets `unknown tool "read": only `run_code` is callable directly — call `read` from inside a `run_code` program instead`.

Behaviors: `ptc-offers-run-code` (the request lists only `run_code`, and the SDK declares exactly the agent's tools), `nested-call-logged` (a program's call runs through the tool pipeline and is logged as a `tool/ptc-dispatch` event whose `parentCallId` is the `run_code` call).

## How it works

[`feature.mjs`](feature.mjs) mounts nothing. Its `compile` gives each agent's tool executor (`littlewhale-tool-surface`, [runtime/tool-surface.mjs](../../runtime/tool-surface.mjs)) the setting `presentation: "ptc"` when that agent's value is `ptc`; the executor then installs the code family's program executor ([tools/code/executor.mjs](../../tools/code/executor.mjs)), which is described in the [code family's README](../../tools/code/README.md). `run_code` need not be named in the agent's tools.

## What it took from which project

DeepSeek Harness's `agent-tool-presentation` modes and its PTC executor's texts and limits (MIT). Kilo Code's code mode and Unsloth Studio have no equivalent; their presets are `native`.

## Limits

- The `deepseek` preset is `native`, as DeepSeek Harness's deployment default; its `ptc` preset is reached by choosing `ptc`.
- Small models write unreliable programs; `littlewhale` keeps `native`.
