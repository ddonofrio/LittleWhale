# Agents

An agent is a role a model plays: a name, descriptions, the models it runs on, the prompts that make its system prompt, and the tools it may call. Agents do nothing alone: they run inside a [swarm](swarms.md), which runs inside a [harness](harnesses.md), which is a node of a [workflow](workflows.md).

Open **My Little Whale** → **Agents**. The view works like every [collection view](desktop.md#collection-views):

- **Add Agent** creates one.
- The **LittleWhale** folder holds LittleWhale's predefined agents, one folder per group: **Workflow Wizard**, **Mini Coder** with its collaborators (see [Mini Coder](#mini-coder)), **Kanban**, the teams that work the predefined Kanban boards, **Self-Improvement**, the Product team of the Self-Improvement board (see [Kanban boards](boards.md) and [Self-Improvement](self-improvement.md)), and **Training**, the Matter Lister, the Judge, and the Adjuster that [Agent training](agent-training.md) calls. The **Vendor** folder holds, one folder per project, the agents of **DeepSeek Harness**, **Kilo**, and **Unsloth Studio** as those projects define them by default: examples of how to model a coding agent in LittleWhale (see [Agents from other projects](#agents-from-other-projects)). Predefined agents open read-only and come without a model: their workflow runs them on the model you choose for it (see [Workflows](workflows.md#options)). **Duplicate** makes an editable copy.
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
| **Agents it may launch** | Which agents of its swarms it may launch as subagents |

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

### Agents it may launch

An agent launches only agents its [swarm](swarms.md#subagents) lets be launched. Here you say which of those this agent may launch: every agent that one of its swarms lets be launched is listed, itself included.

- **All ticked**, as a new agent has them: it may launch any of them, and any you add to the swarm later.
- **Some ticked**: the launch tool shows it only those, and a launch of another is refused with the names of those it may launch.
- **None ticked**: it launches nobody, and is not given the launch tool.

This keeps an agent in its job when it hands work on: one that only reads, allowed to launch only agents that only read, changes nothing through another either. An agent in no swarm that lets its agents launch subagents has nothing to tick yet. A duplicated agent that could launch itself can launch its copy instead; the others it names stay the original ones, so when you duplicate a whole team, put the copies in their swarm and tick them here.

## Mini Coder

**Mini Coder** is LittleWhale's lightweight coding assistant, for models that run on an ordinary computer. You chat with it, and it coordinates: it changes, reads, and runs nothing itself. It hands each piece of work to a collaborator that starts with an empty context window, knows only the brief it is given, and answers in a few lines, so the conversation stays small and your machine responsive.

| Agent | What it does | Tools |
|---|---|---|
| **Mini Coder** | Talks with you, writes each brief, and shows you the finished file | subagents, present |
| **Mini Builder** | Creates or changes the files of one brief, runs the check or the command the brief names, and reports what it changed in at most ten lines | read, grep, write, edit, bash, subagents |
| **Mini Checker** | Looks at what runs and uses it as you would, before a change or after it: opens a page in the browser, looks at it, clicks, types, presses and holds keys, scrolls, and drags; looks at pictures in files, such as those a script saved, and can keep the page's own picture in one; or runs a command or the project's tests. It says what is wrong as a person sees it, and leaves the cause to a builder: it has no tool of its own for reading files. It is the only one of the four that sees an image. It reports **PASS** or **FAIL** in at most fifteen lines, and has no editing tools | read image, bash, and the browser's navigate, snapshot, click, type, press key, hold key, scroll, drag, move mouse, and screenshot; subagents |
| **Mini Scout** | Answers one question, from the code or from the web (how a library is used, what an error means), in at most fifteen lines, with where it found it: `path:line` or the page's address. It changes nothing and runs no commands | read, glob, grep, web search, web fetch, subagents |

Ask for something in your own words. How you want something done counts too: it passes your words on with the work. Mini Coder starts at once, chooses the details you left open, and works on its own until it is done. What only you can settle waits for you under its final answer, and it goes on with the rest meanwhile. When your request is about how something that already runs looks or behaves, it has it looked at first. It asks what it does not know, one question at a time, has the thing built, then tried; what fails goes back to a new builder, at most twice, and what still fails is left for you. At the end it shows you [the file](runs.md#what-agents-show-you). The folder does not have to be a git repository.

A collaborator can give a piece of its own work to a new one, which also starts empty and answers in a few lines, so that a long piece of work does not fill its window. Each launches only what does work of its own kind ([Agents it may launch](#agents-it-may-launch)): a Mini Builder another Mini Builder or a Mini Scout, a Mini Scout another Mini Scout, and a Mini Checker another Mini Checker. So nothing is changed in the name of one that changes nothing. It goes two levels down: those Mini Coder launches can launch, and those they launch cannot. Whether to launch is each agent's choice.

Each of the four gets a [Smart Planner](harnesses.md#smart) once it has worked five minutes on what it was asked or made more than 20 tool calls, so that a small model keeps its way through a long job: the planner writes the goal and the tasks, the agent is told one task at a time, and an answer that comes with work still open is sent back. A collaborator that ends sooner has none and costs no planning time: Mini Coder reads its answer itself. Mini Coder's answer to you is always judged by its planner, however early it comes, but for plain talk. What a collaborator cannot resolve it leaves for the agent that launched it, Mini Coder or another collaborator, and so does a builder that something outside its files, such as a server that does not answer, stops twice in the same way. A planner's reviews run on the same model, so they take time of their own, and they come less often while the work goes well.

Mini Checker looks at a page with screenshots, and at pictures in files, when its model takes images; otherwise it reads the page's text, and says that it could not look at the pictures. LittleWhale goes by what the provider's model list says that the model takes. It needs Chrome or Chromium on this computer ([A tool is left out in a run](troubleshooting.md#a-tool-is-left-out-in-a-run)).

They are in **LittleWhale** → **Mini Coder** in the Agents, Swarms, Harnesses, and Workflows views, and their prompts in the [prompt library](libraries.md#prompts) under **LittleWhale** → **agents** → **Mini Coder**. The items that run them are all named **Mini Coder**:

- **Swarm**: every agent may launch collaborators, each agent one at a time and waiting for its answer, so that a computer runs one model call at a time and two builders never work at once, and as many in all as the work needs. It shares no memory: a swarm's episodic memory lasts across runs, so it would carry one project's notes into another.
- **Harness**: the **LittleWhale** preset (small window assumed, compaction by checkpoint, short tool results, read before edit, repairs of small models' mistakes) changed so that it can work for hours with nobody watching. Nothing ends, refuses, or cuts its work by a count or by the time it takes, but for one case: a subagent whose window has filled three times has too much for one agent, so it is stopped and its work is launched again, [divided](harnesses.md#smart). Tool rounds, tool calls, the length of a reply or of a thought, how long a collaborator works, the lead's compactions, and the tries after a failed or empty answer have no limit. When the window fills, the harness compacts and goes on; when the model's server is away, it waits for it. The way to end the work is the stop button. What remains only gives the turn back to the agent: a command that takes long goes on, and the agent [looks in on it](harnesses.md#turns) every two minutes, or later when it asks to, up to an hour, and waits again, stops it, or sends it to the background; and an answer that does not start, or falls silent, for an hour is asked for again. Every agent has a [Smart Planner and a Task Chronometer](harnesses.md#smart), and a collaborator that finished is not continued: every need gets a new one. The **Delegation depth** is 2, and the limit of one subagent at a time is counted for **Each agent that launches**. The swarm memory and its notices are off. The launch tool asks Mini Coder for the brief of one need, in a text of its own.
- **Workflow**: a chat with the Mini Coder harness.

To use it, click **Mini Coder** on User View and choose the model in its chat ([Mini Coder](mini-coder.md)), or launch the **Mini Coder** workflow from [Runs](runs.md) and choose the model in its run window: every agent of the workflow runs on it, and it stays chosen (the workflow's [Options](workflows.md#options) change it). Duplicate an agent only to give it a model of its own or change it, with the swarm, harness, and workflow that point to it: a collaborator with a model of its own keeps it, so Mini Checker, for example, may run on a larger model than Mini Coder.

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
