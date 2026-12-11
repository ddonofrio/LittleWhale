# workflow

## What it does

Orchestrates subagents: `workflow` runs a JavaScript script the model writes, which starts children with `agent()`, `parallel()`, and `pipeline()` and returns a value; `ralph` runs fresh children one after another on one objective until one reports it complete, blocked, or the round limit is reached.

## How to use it

```js
agents: [{ id: "lead", tools: ["workflow", "ralph", "structured_output", "job_output"], … }]
```

| Tool | Parameters | Classes |
|---|---|---|
| `workflow` | `script`, `meta` (`name`, `description`, `phases`), `args`, `run_in_background` (only with job tools) | `valid`, `args`, `background`, `invalid-arguments`, `failure`, `boundary`, `live` |
| `ralph` | `objective`, `maxRounds` (at most 64) | `valid`, `invalid-arguments`, `failure`, `limits`, `live` |

`ralph` is offered only to an agent that also has `structured_output`: each round's worker reports through it, and a child sees it only when its parent's agent has it. Without it, the node's notes say why `ralph` is missing. `boundary` for `workflow`: the script has no file, process, network, or timer; only its children act, under their own tools' boundaries.

## How it works

`compile` mounts, in the agent's preset, a group (`lw-workflow`, isolating `workflowEngine`) with DeepSeek Harness's `@deepseek-ai/dsh-workflow-ptc` engine, `@deepseek-ai/dsh-tool-workflow` (background runs on only with job tools), and the experimental `@deepseek-ai/dsh-tool-ralph` (`maxRounds: 64`, the ceiling of DeepSeek Harness's Ralph bundle). Both start children with the platform's `spawn` provider, so a child runs on its parent's preset, tools, and model; the platform's `subagents` and `ptcRuntime` services at the root do the rest. The tests answer the children with the scripted model's routes (`e2e/children.mjs`).

## What it took from which project

The engine and tools are DeepSeek Harness's (MIT).

## Limits

- A child has its parent's tools, `workflow` and `ralph` included; DeepSeek Harness's prompts tell a Ralph worker not to call `ralph`.
- `ralph` is experimental in DeepSeek Harness.
