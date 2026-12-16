# Agents

An agent is a role a model plays: a name, descriptions, the models it runs on, the prompts that make its system prompt, and the tools it may call. Agents do nothing alone: they run inside a [swarm](swarms.md), which runs inside a [harness](harnesses.md), which is a node of a [workflow](workflows.md).

Open **My Little Whale** → **Agents**. The view works like every [collection view](desktop.md#collection-views):

- **Add Agent** creates one.
- The **LittleWhale** folder holds LittleWhale's predefined agents, one folder per group: **Workflow Wizard**, **Little Coder** with its collaborators (see [Little Coder](#little-coder)), **Kanban**, the teams that work the predefined Kanban boards, **Self-Improvement**, the Product team of the Self-Improvement board (see [Kanban boards](boards.md) and [Self-Improvement](self-improvement.md)), and **Training**, the Matter Lister, the Judge, and the Adjuster that [Agent training](agent-training.md) calls. The **Vendor** folder holds, one folder per project, the agents of **DeepSeek Harness**, **Kilo**, and **Unsloth Studio** as those projects define them by default: examples of how to model a coding agent in LittleWhale (see [Agents from other projects](#agents-from-other-projects)). Predefined agents open read-only and come without a model: their workflow runs them on the model you choose for it (see [Workflows](workflows.md#options)). **Duplicate** makes an editable copy.
- Right-click an agent for **Duplicate** and **Delete**; drag to reorder; right-click the empty view for **Sort Alphabetically**.
- A **dumbbell** on an agent's tile, and under its name in its window, says which workflows and models it is trained for, each model a link to its training ([Agent training](agent-training.md#the-marks)).
- A **green dot** marks an agent with at least one model. An agent without one is dimmed, and hovering it says so and how many models, prompts, and tools it has. An incomplete agent is still saved. A prompt is not needed: an agent without one runs with its harness's own (the harness's **Prompt for an agent without one** option).

## The agent form

| Field | What it is |
|---|---|
| **Name** | How people and the interface refer to the agent |
| **Description** | What the agent is for, for people |
| **Description for agents** | What other agents read when they choose which agent to launch as a subagent: what it does and when to use it. Left empty, they read the description |
| **Models** | One or more models, each with its reasoning effort |
| **Prompts** | Library prompts and texts of your own, joined in order into its system prompt |
| **Tools** | The tools it may call |

**Confirm** or the close button saves. **Delete** removes the agent.

### Models

Pick one or more models. Only models of **online** providers are offered, grouped by vendor, each listing the providers that serve it.

- The **first** model answers. The others take over, in order, when it fails (for example, when its provider is down).
- A chip's **↑** moves a model up.
- If the agent's swarm allows it, the agent may also switch among its own models with the `set_model` tool.

### Reasoning effort

Under each model chip is its reasoning effort. The list shows only the levels that model supports: **Off** (when it can be turned off), **Minimal**, **Low**, **Medium**, **High**, **Extra High**, **Max**. The model's own level is marked **(default)** and selected until you choose another: High or Extra High for Anthropic models, High for OpenAI, otherwise Medium, unless the model names its own. A model that only turns thinking on and off offers **On** and, when possible, **Off**. A model without reasoning says **No reasoning**.

Choosing the default again stores nothing, so the agent keeps following the model's own default.

The levels come from LittleWhale's tables, which do not know every new model. For a model they do not know, or know wrongly, declare how it reasons in its [model settings](providers-and-models.md#reasoning); the list then offers what you declared.

### Prompts

The system prompt is built in order from:

1. prompts from the [prompt library](libraries.md#prompts), ordered like the models (↑ moves one up);
2. any number of texts of your own: click **Add Text of Your Own**.

**Show the system prompt** previews the result. Write the agent's job, inputs, outputs, and rules in your own text; keep it short for small models.

A library prompt may also be one **section** of a prompt file: the text under one of its headings. Its chip reads `<prompt> › <section>`. The agents from other projects use sections to take, from a copied prompt that also holds its description and variants, only the part their project sends. Duplicating such an agent keeps its sections.

With no prompt at all, the agent runs with its harness's own: under the DeepSeek Harness preset, "You are a coding agent powered by the <model> model."; under Kilo Code's, Kilo Code's long prompt for the model's family.

### Tools

Pick any number of tools from the [tool library](libraries.md#tools), grouped by project and category. None is required: without tools, the model answers in plain text, which ends its turn.

Some tools come from the agent's swarm rather than from this list: launching subagents, messaging, shared memory, and switching models are given by the [swarm's settings](swarms.md). When a swarm needs a tool the agent lacks, the swarm form offers to add it.

If the tool library changes and a tool you saved is no longer kept, LittleWhale replaces it with the tools that do its job now, or drops it when no tool does. The form says once, under the tools, which were replaced or dropped and why; closing the form saves the agent with its new tools.

## Little Coder

**Little Coder** is LittleWhale's coding agent for models with small context windows. A small window fills after a few file reads, and what a compaction drops is gone, so Little Coder keeps its own window for decisions and hands everything heavy to collaborators that each start with an empty window and answer in a few lines:

| Agent | What it does | Tools |
|---|---|---|
| **Little Coder** | Talks with you, plans the task in at most seven small steps (its todo list), hands each step to a collaborator with a fixed brief (goal, files, change, what to keep, when it is done), and reports. It makes a change of a few lines itself | read, glob, grep, edit, bash, todo list, questions to the user, search of its own earlier conversation, subagents |
| **Little Scout** | Answers one question about the code, with places as `path:line`, in at most fifteen lines. It changes nothing and runs no commands | read, glob, grep |
| **Little Builder** | Makes the one change of a brief, runs the brief's check, and reports what it changed in at most ten lines | read, glob, grep, edit, write, bash, todo list |
| **Little Checker** | Runs the project's tests, build, or linter, reads `git diff`, and reports **PASS** or **FAIL** with the key failures. It has no editing tools | read, glob, grep, bash |
| **Little Planner** | Turns a task into a plan of small, self-contained steps for Little Coder, asking Little Scout about the code and you about choices that are yours. It changes no code | read, glob, grep, questions to the user, present a plan, subagents |

They are in **LittleWhale** → **Little Coder** in the Agents, Swarms, Harnesses, and Workflows views, and their prompts in the [prompt library](libraries.md#prompts) under **LittleWhale** → **agents** → **Little Coder**. Each agent has a short prompt and only the tools its job needs, since every tool's description takes room in the window.

They come with the swarms, harnesses, and workflows that run them, all named after them:

- **Swarms**: **Little Coder** (Little Coder, which may launch Little Scout, Little Builder, and Little Checker, three at a time and sixty in all) and **Little Planner** (Little Planner, which may launch Little Scout, three at a time and twenty in all). Subagents start with a fresh context and the caller waits for their answers. The swarms share no memory: a swarm's episodic memory lasts across runs, so it would carry one project's notes into another.
- **Harnesses**: **Little Coder** and **Little Planner** hold the **LittleWhale** preset (small window assumed, compaction by checkpoint, short tool results, read before edit, repairs of small models' mistakes) with four changes: forty tool rounds a turn, ten minutes a tool call (test suites), and the swarm memory and its notices off. **Little Planner** also has plan mode on, handing an approved plan to a new session, and advising rather than restricting, since the planner has no tool that changes files.
- **Workflows**: **Little Coder** is a chat with the Little Coder harness. **Little Coder Plan then Code** starts with Little Planner: turn **Plan mode** on in the planner's node properties, with your task, and the plan it presents goes to Little Coder when you answer **Start new session**; Little Coder's answers come back to you.

To use them, launch the **Little Coder** or **Little Coder Plan then Code** workflow from [Runs](runs.md) and choose the model in its run window: every agent of the workflow runs on it, and it stays chosen (the workflow's [Options](workflows.md#options) change it). Duplicate an agent only to give it a model of its own or change it, with the swarm, harness, and workflow that point to it: a collaborator with a model of its own keeps it, so a collaborator may run on another model than Little Coder, a larger one for Little Checker, for example.

## Agents from other projects

**Vendor** holds the agents of three projects, each as its project runs it by default. Each is placed in a swarm, a harness, and a workflow of the same folder, so it runs as it is: launch the workflow and choose the model in its run window. Duplicate an agent only to give it a model of its own or change it. Where a project bundles in one setting what LittleWhale splits into an agent (prompt and tools), a swarm (who launches whom), and a harness (behavior), the catalog splits it the same way.

| Project | Agents |
|---|---|
| **DeepSeek Harness** | **Coding Agent** (its Standard and PTC presets: they differ in the harness), **Minimal**, **Pair Lead** and **Pair Coder** (its Pair of Coders preset: one preset with two roles, so two agents) |
| **Kilo** | **Code**, **Plan**, **Ask**, **Debug**, **Orchestrator**, which a session starts with, and **General** and **Explore**, which they launch. Their permissions, such as Explore's read-only shell, are rules of their harness |
| **Unsloth Studio** | **Studio Chat**: a new chat, with the tools it starts with |

The prompts each project sends for its background tasks (titles, compaction, summaries) are in the [prompt library](libraries.md#prompts), under each project's **Tasks** folder. Each project's `VENDORED.md`, in [`agents/vendor`](../agents/README.md), says where every value comes from and what LittleWhale cannot reproduce yet.

## Searchable selectors

Models, prompts, and tools are picked with the same selector:

- Type to filter; every word must match the name, details, or group.
- **Arrow keys** move through matches; **Enter** or a click picks one. After a pick, the search stays selected so you can type the next one.
- **Escape** closes the list; **Backspace** in an empty box removes the last choice.

## Tips for small models

- Give each agent one clear job and only the tools that job needs. Every tool's description takes room in the context window.
- Put the most specific instructions in your own text, last: the harness puts the agent's own words at the end of the system prompt.
- Add a second, larger model as a fallback when the first one is local and might fail.
- Use several narrow agents in a swarm (or several harnesses in a workflow) rather than one agent that does everything.
