# agents

## What it does

The tools agents use with each other: `subagent`, `subagent_fork`, and `list_subagent_models` to launch; `send_message`, `list_agents`, `wait_agent`, and `interrupt_agent` to talk to and stop agents; `set_model` and `set_reasoning_effort` for an agent's own model and effort; and `structured_output`, with which a subagent launched with an output schema answers.

## How to use it

Give an agent the tool ids in its `tools`. Its swarm decides which it gets (features/agent-definition/rules.mjs `swarmTools`), and the subagents feature's options decide the rest: `subagent_fork` only when `childContext` is not `fresh`; `list_subagent_models` only when `childModelChoice` is `caller-may-pick`; no launch tool at `maxDepth` 0, and none for an agent already at the depth. A tool withheld is left out with a note. `structured_output` is offered to a subagent launched with an `output_schema`, when its agent has the tool.

The subagent tool's parameters follow the options: `task_id` with `resumeChild`, `model` with `caller-may-pick`, `background` with `model-chooses`, `output_schema` when an agent it may launch has `structured_output`. Its description lists the agents it may launch, one line each. A launch needs only `prompt` and `agent`, and `agent` may be left out when the caller may launch one agent only; `description` is a label for display, taken from the prompt's first words when left out, in `subagent_fork` too. A continuation needs only `task_id` and `prompt`. An optional text sent empty or blank (`task_id`, `name`, `model`, `description`, `agent`) is read as left out.

Each tool's description is its prompt file under [prompts/littlewhale/tools](../../../prompts/littlewhale/tools) and its parameters its library file under [tools/littlewhale/agents](../../../tools/littlewhale/agents).

## How it works

[`family.mjs`](family.mjs) gives each agent one preset row, `littlewhale-agent-tools`, with the tools it gets, the agents it may launch, its models, and the harness's subagent options. [`plugin.mjs`](plugin.mjs) registers the tools with [`texts.mjs`](texts.mjs)'s descriptions and parameters; the launch tools are registered with a condition that hides them from an agent at the harness's depth. Launches go through the subagents feature, messages, waits, and stops through the agent-messaging feature, and `set_model` and `set_reasoning_effort` select the route on the calling agent and record the choice through the agent-definition feature, so a continued session keeps it. `structured_output` is DeepSeek Harness's, registered in the subagent's own scope.

## What it took from which project

- DeepSeek Harness: the tools' names and roles (`tool-subagent`, `tool-subagent-control`, `structured_output`), wait_agent's bounds.
- Kilo Code (commit 7c44bcc, MIT): the subagent tool's `task_id`, `background`, and `model` parameters and its agent list.
- LittleWhale's old runtime: `set_model` and `set_reasoning_effort` and their texts (`web/runtime/cordis/swarm-tools.mjs`, `web/runtime/swarm-state.mjs`).

## Limits

- The tools run on LittleWhale's plugins, not DeepSeek Harness's `tool-subagent` and `tool-subagent-control`, whose messaging stops at one subagent tree and whose launch is background only; their library entries under tools/vendor describe DeepSeek Harness's tools, and the ones the engine offers are under tools/littlewhale/agents.
- `set_reasoning_effort` offers the levels the runtime knows of the agent's first model; a model the runtime's catalog does not describe has none.
