# code

## What it does

Tools that run code. Its one tool is `run_code`, DeepSeek Harness's programmatic tool calling: the model writes a TypeScript program that calls the agent's other tools as functions, several in one step, and sees only what the program inspects. Its library entry is [`tools/vendor/deepseek-harness/code/run-code.json`](../../../tools/vendor/deepseek-harness/code/run-code.json), its description [`prompts/vendor/deepseek-harness/tools/run-code.md`](../../../prompts/vendor/deepseek-harness/tools/run-code.md).

## How to use it

`run_code` is a way of presenting an agent's tools, so the [tool-presentation](../../features/tool-presentation/README.md) feature turns it on:

```js
agents: [{ id: "coder", tools: ["read", "grep", "bash"], … }],
agentOptions: { coder: { "tool-presentation": { toolPresentation: "ptc" } } }
```

The model then calls `run_code({ code, description, timeoutMs? })`, and inside the program `await tools.read({ file_path: "a.txt" })`, `inspect(…)`. Naming `run_code` in an agent's tools under `native` presentation offers nothing, and the node's notes say: `The tool run_code is not offered to Coder: its tools are presented natively. Set tool presentation to programs (ptc) for Coder to give it run_code over its other tools.`

| Class | Test |
|---|---|
| `valid` | A program reads two files through its `read` binding; the result holds what it inspected |
| `invalid-arguments` | A call without `description` is an error naming it |
| `failure` | A program that throws is `code run failed` with its message |
| `boundary` | A program sees no binding for a tool the agent lacks (`glob` beside `grep`), and a direct call to `grep` is refused |
| `limits` | At one nested call a minute (a test feature sets `ptcLimits`), a program given a minute may make one nested call; the second stops it |
| `live` | A live small model reads a file through a program |

## How it works

[`executor.mjs`](executor.mjs) is the program executor of a preset whose agents are presented as programs; [runtime/tool-surface.mjs](../../runtime/tool-surface.mjs) installs it in place of the native one, so the preset still has one executor. DeepSeek Harness's own PTC executor is not mounted: it binds every tool registered in the scope, under registered names, so a program could reach a tool the agent was not given. Instead:

- `describe` offers only `run_code`;
- the system prompt's sections are DeepSeek Harness's PTC-only notice and the SDK rendered by its `renderToolsSdk` over the surface's tools, under their library ids ([`surface.mjs`](../../runtime/surface.mjs) `boundDefinitions`);
- `run_code` is DeepSeek Harness's public `createRunCodeTool` over those same definitions, so a program's nested calls go through the tool pipeline with pre-execute policy (the environment rule included, which sees the library id), approvals, guards, and `tool/ptc-dispatch` logs. One program tool is built for each distinct set of definitions and reused;
- a direct call to any other tool gets DeepSeek Harness's refusal.

The program runtime is the root's `ptc-runtime` row (`@deepseek-ai/dsh-ptc-runtime-node`, persistent REPL, 120 s by default and 600 s at most). Nested calls: 1024 a minute of the program's time-out, 10 at once (DeepSeek Harness's defaults); a feature may set another rate with the executor setting `ptcLimits: { maxSubCallsPerMinute }`. The agent's own limit on calls at once (tool-call-parallelism) applies to its `run_code` calls.

## What it took from which project

DeepSeek Harness's `tool-executor-ptc` (MIT): `createRunCodeTool`, `renderToolsSdk`, the texts of `run_code`'s description, the PTC-only notice, the refusal of a direct call, and the limits. No code was copied; the texts are quoted in `executor.mjs` with their source lines.

## Limits

- DeepSeek Harness's host reset of a program's environment (`PtcExecutor.reset`) is not offered.
- Each set of definitions an agent's program tool is built for keeps its listeners until the node closes.
- Two presets presented as programs each register sections under DeepSeek Harness's names `tools:ptc-only` and `tools:sdk`; each renders only for its own agents.
