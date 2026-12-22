---
name: Building workflows
source: prompts/littlewhale/docs/building-workflows.md
kind: reference
used: Read by the Workflow Wizard agent before it builds anything, as its guide to every piece of a workflow; also a guide for people.
---

# Building workflows in LittleWhale

A workflow is only as good as its weakest piece. LittleWhale runs small models, and small models fail in small ways: they loop on the same command, flood their context with tool output, forget the task after a compaction, or wait forever on a subagent. Each piece below is where one of those failures is prevented. Building a workflow means deciding every piece on purpose, not leaving defaults that happen to be there.

The pieces build on each other, in this order:

```
prompt  ->  agent  <-  tool
              |
            swarm        (agents that work together, and what they may do)
              |
           harness       (how the swarms run: limits, loops, output, compaction)
              |
           workflow      (harnesses and users joined by arrows, with a start)
              |
             run         (one execution, in an environment folder, with logs)
```

`web/README.md` documents every field and request; this guide says what each one is for and why it matters.

## Prompts

A prompt is a Markdown file with front matter under `prompts/` (`prompts/README.md`). An agent's system prompt is its prompts joined in order, then any texts of its own.

- **What it decides**: everything the agent knows about its task, its inputs, where to write, and when it is done. An agent never sees the workflow, the harness, or the other agents unless its prompt or its tools tell it.
- **Why it matters**: a vague prompt is the main cause of an agent that wanders, asks questions nobody will answer, or never stops. Say what done looks like and what to answer at the end. Say what not to do (no extra files, no servers left running) when the task invites it.
- **Reuse**: the vendored prompts (Kilo Code, DeepSeek Harness, Unsloth Studio) are the system prompts those harnesses send; they give an agent a coding persona. A task prompt of your own then comes after them. A vendored file often holds a description and variants beside the prompt: name only the part to send with `{"path", "section": "Prompt"}`, the text under that heading. An agent with no prompt runs with its harness's own (`fallbackPrompt`).

## Tools

A tool is a JSON file under `tools/` (`tools/README.md`). An agent's tools are paths in that library. Only tools the engine runs are given to an agent (`GET /api/tools` says which, and `engine/tools/` holds them); the others are left out, and the run says so in its chat when it starts.

- **What it decides**: what the agent can do at all. Without `bash` it cannot run anything; without `write` it cannot produce a file; without `subagent` and `wait_agent` it cannot delegate.
- **Why it matters**: every tool is also a way to go wrong. Give an agent the tools its task needs and no more: a tester that only writes one file does not need `web_fetch`; a judge that only reads and runs checks does not need `edit`.
- **Tools of your own**: a tool or a script a workflow needs that the library lacks belongs in the repository, not in a temporary folder: a tool file under `tools/littlewhale/` (`tools/README.md` says how it is written), and a script under the environment's folder or `tools/littlewhale/`, with the agent's prompt saying where it is, what it does, and how to run it (with `bash`). An agent only knows a script exists if its prompt tells it.
- **Swarm tools**: what a swarm allows (subagents, messages, memories, model switching) works only through tools; when the swarm asks for a tool an agent lacks, add it to the agent.

## Agents

An agent (`POST /api/agents`) is a name, a description, a description for agents, models, prompts, tools, and a reasoning effort per model.

- **Models**: the first answers; the others take over, in order, when it fails. A fallback is also a model the agent may switch to with `set_model` when its swarm allows switching. Each model comes from `GET /api/models` with its `providerId` and `modelId`. Choose the model for the job: the model under test when testing a model, a strong model for a judge or a planner.
- **Reasoning effort**: per model; leave it at the model's default unless the task calls for more or less thinking.
- **Description for agents**: what other agents read when they choose which agent to launch as a subagent. Make it say plainly what the agent does and when to launch it.
- **Why it matters**: an agent is the unit that thinks. Its model decides how capable it is; its prompts and tools decide what it is asked and allowed to do.

## Swarms

A swarm (`POST /api/swarms`) is one or more agents and what they may do together.

- **Agents, and which start**: the agents that run when the swarm starts. Others only run when launched as subagents.
- **Switch model, set effort**: whether each agent may change its own model or reasoning effort (`set_model`, `set_reasoning_effort`). Off unless an agent truly needs it: a model under test must not switch away from itself.
- **Subagents**: whether agents may launch subagents, which agents can be launched, how many run **at the same time** (`parallel`), and how many the swarm launches **in all** (`serial`; the harness refuses the next one, and `null` sets no limit). A number is a hard limit: a judge that must launch 27 testers needs `serial` of at least 27 (and room for retries), and `parallel` decides how many models are tested side by side.
- **Stop others**: whether agents may stop subagents they did not launch.
- **Messages**: whether agents may message each other (`send_message`).
- **Memory**: per agent and memory (Full Context, Compacted Context, Dialogue, Episodic Memory, Plans): None, Read, Write, or Read & Write. Give each agent the access its role needs: a tester rarely needs any; a coordinator may need to read plans or the episodic memory.
- **Why it matters**: the swarm is where agents are kept apart or let together. Limits that are too low stop the work halfway; access that is too wide lets agents disturb each other.

## Harnesses

A harness (`POST /api/harnesses`) runs one or more swarms: it enforces what each swarm allows and sets every option of Little Whale Harness, the engine that runs it. `GET /api/harness/options` lists the options by group and feature, each with its kind, range or choices, help, whether it may differ per agent (`perAgent`), and when it matters (`when`), and the four presets with their values: **LittleWhale** (tuned for small models), **DeepSeek Harness**, **Kilo Code**, and **Unsloth Studio**. A harness is saved as `{"name", "swarmIds", "options": {"<feature id>": {"<option id>": value}}, "agentOptions": {"<agent id>": {"<feature id>": {"<option id>": value}}}}`; an option left out takes LittleWhale's value, and the server refuses a value an option does not take, saying which. Start from the values of the preset that fits (copy them from `presets`), then look at the options that matter for the agents it runs: a harness left at a preset was not configured.

What to look at first, by group:

- **Turns**: how many steps an agent takes before it must answer in text, how many tool calls run at once, and how long a tool call may run. A command that hangs (a server left in the foreground, a watcher, a prompt waiting for input) holds the agent until the time limit ends it; an agent that keeps calling tools without end is stopped by the step limit.
- **Tool calls**: whether calls a small model writes as text are run, how broken calls are repaired, what happens when an agent repeats the same call (remind it, ask the user, or answer that the result still holds), and whether a model that stops at a plan is nudged to act. "Ask the user" stops a workflow that runs on its own until someone answers. These help small models a great deal and cost little.
- **Model**: sampling, reasoning, the reply's length, retries of a failed request, and time-outs.
- **Context**: when and how an agent's context is compacted (a summary, dropping the oldest turns, or keeping only the latest turn), how much recent context is kept word for word, and how long tool results may be. A long task on a small window compacts many times; an agent whose instructions are lost in a summary forgets its task. Match the strategy to the agent, and set it per agent (`agentOptions`) where agents differ.
- **Prompt**, **Permissions**, and **Agents**: what goes into the system prompt, what an agent may do outside its folder and whom it asks, and how subagents, messages, questions, and plans work.

Subagents run on the model of the agent that launched it, whatever the launched agent's own models say. Work that must run on another model (one model under test per task, a strong judge) needs its own agent with that model at the head of a harness of its own, or a swarm whose `set_model` lets the agent switch. `wait_agent` waits for the given time (`timeout_ms`, from 10 seconds to an hour, 30 seconds by default) and returns what has finished: call it again until every subagent has answered, and give the subagents limits (steps, time) so that none can keep it waiting forever.

## Workflows

A workflow (`POST /api/workflows`) is a canvas of harness nodes and user nodes joined by arrows, with one start (`web/public/workflow.js`). Nodes are 168×64 pixels; place them so they do not overlap.

- **Arrows**: where a node's output goes. A user's message goes to every node their arrows reach; when the harnesses among them have answered, the turn comes back to that user. A harness's answer that no user asked for follows the harness's arrows: the harnesses it reaches work on it, and the first user it reaches has the next turn.
- **The start**: where the run begins. A workflow that starts at a harness runs on its own as soon as it is launched: the harness is told to begin, and its prompt holds the task. A workflow that starts at a user waits for that user to write first.
- **Plan arrows**: an arrow `{"from", "to", "on": "plan"}` from a harness carries, instead of its answers, the plan one of its agents presents in plan mode once the user approves it with "Start new session". Use one to hand a planner's approved plan to the harness that implements it (see the Kilo Plan then Code workflow under `workflows/vendor/kilo`). Two nodes may have one arrow of each kind.
- **Ends**: a user node with no arrow out is an end. An answer that reaches it finishes the run, and shows in the chat as its result; the run's window opens to show it.
- **Two shapes**:
  - *Closed*: the work is known in advance (an evaluation, a batch of tasks). Start at the harness, with an arrow from the harness to an end user. The user launches it and gets the results; nobody has to type "start".
  - *Interactive*: the user steers the work turn by turn. Start at the user, with an arrow to the harness and one back.
- **Why it matters**: the shape decides whether the workflow works on its own, whether it ends, and where its results go.

## Runs

A run (`POST /api/runs`, or Launch in the Runs view) executes a workflow in an **environment**: a folder that is the only place its agents may read and write. Its logs go to a log group (`~/.littlewhale/logs/<log group>/<run id>/`), with each harness's trace. While harnesses work, the user may queue messages, steer one into their work, or stop them; the run's icon on the desktop shows its state.

### Token usage

Every model call is in the harness's trace (`~/.littlewhale/logs/<log group>/<run id>/<node>.trace.jsonl`, also `GET /api/runs/<id>/trace?node=<node>`): each `assistant/message` event holds the call's `usage` (`inputTokens` without the cached part, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens`, and `reasoningTokens` when the provider counts them) and the model that answered. `GET /api/runs/<id>/insight` adds it up per run, per harness node, and per agent, with times and tokens per second; the run's Properties panel shows the same. A workflow that measures models reads usage from there instead of estimating it.

## Parallel work

Independent tasks can run side by side, and a workflow that runs them one by one takes as long as all of them together. LittleWhale offers parallelism at three levels:

- **Subagents**: a swarm's `parallel` lets an agent run several subagents at once (one per model under test, one per file, one per task), and `wait_agent` collects them.
- **Tool calls**: `maxParallelToolCalls` lets one step run several tool calls at once.
- **Harnesses**: a user's or a harness's arrows to several harnesses set them all working on the same message, each in its own runtime, and the run waits for all of them.

Look for tasks that do not depend on each other's results, and run them in parallel up to what the providers, the machine, and the budget allow. Keep in series what must be: a step that needs another's output, or tasks that write the same files.

## Limits: think about them for every agent

Every limit above exists because something can run away. Before you finish, ask for each agent: how many steps and tool calls does its task need, and what stops it after that? How long may a command run? How much output can one tool call return? How many subagents will be launched in all, and how many at once? What happens when it repeats itself? What happens when its context fills up? A limit set to what the task needs, with some room, turns a stuck agent into a clear failure instead of an endless run.
