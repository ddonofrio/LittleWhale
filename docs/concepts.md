# Concepts

LittleWhale builds workflows out of a few kinds of items, each made from the ones below it:

```
prompt  ->  agent  <-  tool
              |
            swarm        agents that work together: who starts, who may launch whom, what memory they share
              |
           harness       how a swarm runs: the loop, its limits, the context, permissions, safety
              |
           workflow      harnesses and people joined by arrows, with a start
              |
             run         one execution, in a folder that is the only place its agents may write
```

You build them in this order (agents first, workflows last) and launch the result as a run. The [Workflow Wizard](workflow-wizard.md) can build the whole stack for you from a goal.

A [Kanban board](boards.md) puts workflows to work as teams: each team is a workflow, and the board launches its runs itself, one at a time, for the tickets on its columns.

[Agent training](agent-training.md) fits an agent to the model it runs on: in its place in one workflow, it adjusts everything around that model until the agent's work comes near a strong model's, and the result applies whenever that workflow runs the agent on that model.

## Glossary

| Word | Meaning |
|---|---|
| **Inference provider** | A service that answers model requests, such as OpenRouter, OpenAI, or a local LM Studio or Ollama server. Its API key stays on your machine, in the server; no agent sees it. See [Inference providers and models](providers-and-models.md) |
| **Model** | One model served by one provider. An agent runs on a model; the same model may be served by several providers |
| **Prompt** | A text that tells a model who it is and how to work. The [prompt library](libraries.md#prompts) holds LittleWhale's prompts and, for reference, those of DeepSeek Harness, Kilo Code, and Unsloth Studio |
| **Tool** | Something a model may call to act: read a file, run a shell command, search the web, launch a subagent. The [tool library](libraries.md#tools) shows exactly what the model is told about each tool |
| **Agent** | A role a model plays: a name, descriptions, one or more models, prompts, and tools. See [Agents](agents.md) |
| **Subagent** | An agent that another agent launched to do one task. It answers the agent that launched it, not you |
| **Swarm** | One or more agents and what they may do together: which start, whether they launch each other as subagents, message each other, switch models, and share memory. See [Swarms](swarms.md) |
| **Harness** | Everything around the models that makes them work: the loop, limits, context management, permissions, safety, and integrations. A harness runs one or more swarms. See [Harnesses](harnesses.md) |
| **Preset** | A set of values for every harness option: **LittleWhale** (tuned for small models), **DeepSeek Harness**, **Kilo Code**, or **Unsloth Studio** (each reproducing how that product behaves). Applying a preset fills in the options; the harness does not remember which preset it came from |
| **Option** | One setting of a harness feature, such as the step limit or when to compact the context. Some options may take a different value for one agent |
| **Workflow** | A canvas of harness nodes and user nodes connected by arrows, with one start. An arrow says where a node's answer goes. See [Workflows](workflows.md) |
| **User node** | A person in a workflow. A message from a user goes to every node its arrows reach. A user node with no outgoing arrows is an **end**: an answer that reaches it finishes the run |
| **Run** | One execution of a workflow. A workflow has at most one run of yours in progress at a time; the runs a board launches for its teams are not counted. See [Runs](runs.md) |
| **Environment** | The folder a run's agents work in: the only place they may write. By default a new folder in `~/.littlewhale/environments/` |
| **Log group** | Where a run's logs go: a folder in `~/.littlewhale/logs/`. Several runs may share one |
| **Turn** | What an agent does with one message, from the message to the answer |
| **Step** | One model request within a turn, plus the tool calls its answer asks for. A turn ends when a step asks for no tool, or a limit or a stop ends it |
| **Session** | An agent's conversation. Sessions are kept, so a run continues where it left off even after the server restarts |
| **Context window** | How much text a model can read at once, in tokens. When an agent's conversation fills it, the harness **compacts** it (summarizes or drops older parts) according to its options |
| **Approval** | A question the harness asks you before a tool call runs, such as a write outside the environment. Which calls ask depends on the harness's permission options |
| **Trace** | The record of every model call, message, thought, and tool call of every agent in a run, in each harness's current conversation. It is what the statistics and the journal are drawn from; the traces of earlier conversations stay in the [logs](schedules-and-logs.md) |
| **Board** | A Kanban board: columns, the tickets on them, and the teams that take them, working in one git repository, its directory. See [Kanban boards](boards.md) |
| **Ticket** | A card on a board: a story you or a team wrote, or one of the tasks it is broken into. Its column says what happens to it next; it keeps its notes and the calls of the teams that worked on it |
| **Team** | A workflow a board calls for a ticket: it is given one message, does its part, gives its verdict with the board's tools, and its run ends |
| **Training** | One agent trained in its place in one workflow for one model: its prompt, tools and harness options adjusted, never the model, until its output comes near a strong model's on a set of problems. It applies only when that workflow runs that agent on that model. See [Agent training](agent-training.md) |
| **Predefined item** | An agent, swarm, harness, workflow, or board that comes with LittleWhale, such as the Workflow Wizard's, Little Coder's, or the Kanban boards' teams. It shows in the **LittleWhale** folder, or for another project's in **Vendor**, is read-only, and can be duplicated into one of your own. A predefined agent has no model: a predefined workflow runs as it is on the model you choose when you launch it, which stays chosen as the workflow's [option](workflows.md#options) |

## How a message travels

1. You write in a run's journal. The message goes to every node your user node's arrows reach.
2. Each harness that receives it gives it to its **lead agent**: the first agent of its swarms that starts on launch. The lead works in steps, calling tools and, if its swarm allows, launching subagents.
3. When a harness answers, the answer follows that harness's arrows: to other harnesses, which work on it, or to a user node, whose turn it becomes.
4. The run **finishes** when an answer reaches an end user (a user node with no outgoing arrows), unless the answering harness has an arrow to itself, or when no harness is working and no user has the turn.

A workflow that starts at a user node is a conversation. One that starts at a harness runs on its own when launched, like a batch job, and usually ends at an end user.

## Small models first

LittleWhale is designed so that small models (down to about 9B parameters, running on your own machine) can do real work. The **LittleWhale** preset turns on repairs and limits that a small model needs: it reads tool calls a model wrote as text, repairs broken arguments, stops runs of malformed calls and of the same failing call, nudges a model that stalls, and keeps the context tight. Large models work too; the other presets run them the way the product they know would.
