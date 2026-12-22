# Prompt and tool libraries

Agents are built from two libraries: prompts, which tell a model who it is and how to work, and tools, which let it act. Both are browsed in My Little Whale and picked in an [agent's form](agents.md).

Both views work like a file browser:

- A **path bar** above the icons shows the current folder; click one of its names to go back there.
- A click, tap, or Enter opens a folder in place. **Backspace** or **Alt+Up** goes up.
- Each view remembers its folder while you switch locations.

The libraries are read-only in the interface. They are the repository's [`prompts/`](../prompts/README.md) and [`tools/`](../tools/README.md) folders, so new prompts and tools are added as files there (the [Workflow Wizard](workflow-wizard.md) does this when a workflow needs them).

## Prompts

Open **My Little Whale** → **Prompts**.

| Folder | Contents |
|---|---|
| **LittleWhale** → **agents** | The prompts of LittleWhale's predefined agents, such as the Workflow Wizard |
| **LittleWhale** → **tools** | The descriptions of LittleWhale's own tools |
| **LittleWhale** → **docs** | Guides agents read, such as how a workflow is built |
| **Vendor** → DeepSeek Harness, Kilo, Unsloth Studio | The prompts those projects send to their models, copied verbatim for reference, each with its license |

Opening a prompt shows it in its own window: its **name**, its folder, its **kind** (a system prompt, a system-prompt section, a tool description, an agent or mode prompt…), **when it is used**, **where it was copied from**, and its text, with a **Copy** button.

In copied prompts, `{{variable}}` marks something the original program fills in, and text that depends on a condition is kept under a `## <condition>` heading.

### Using prompts in agents

An agent's system prompt is its prompts joined in order: library prompts first, then texts of your own. A good start is a vendored system prompt (to get the behavior of DeepSeek Harness or Kilo Code) followed by a text of your own that describes the agent's job. See [Agents](agents.md#prompts).

## Tools

Open **My Little Whale** → **Tools**. The library holds **one tool per job**: when several projects had a tool for the same job, LittleWhale kept one.

| Folder | Contents |
|---|---|
| **LittleWhale** | LittleWhale's own tools, tools merged from several projects, and tools adapted from another project |
| **Vendor** → DeepSeek Harness, Kilo, Unsloth Studio | Tools kept as those projects define them |

Inside, tools are grouped by category: Files, Shell, Web, Agents, Planning, Memory, Schedule, Code, Media, Computer Use, MCP, Knowledge, Other.

**Hover** a tool to see its id, its summary, and whether this installation's engine runs it.

### A tool's window

Opening a tool shows:

| Field | Meaning |
|---|---|
| **Name** and **id** | The id is what the model calls |
| **Folder** and **summary** | Where it is and what it does |
| **Engine** | Whether LittleWhale's engine runs it, and in which tool family. A tool no family lists is not runnable yet |
| **Offered** | When the engine offers it to an agent: always to an agent that lists it, sometimes only when an option, the swarm, or the client allows it |
| **Needs** | What it needs and whether this installation has it: a program on the PATH, the platform (for example, macOS for desktop control), or something that depends on the run, such as a model for a service (embeddings, images, speech…) |
| **In DeepSeek Harness / Kilo Code / Unsloth Studio** | For a vendored tool, when that project offers it |
| **Experimental** | Whether it is experimental |
| **Parameters** | A table: name, type, required, description, default |
| **Description** and **guidance** | Exactly what the model is told about the tool, and the system-prompt guidance about it, each with **Copy**. A prompt's name opens it in its own window |

What this window shows of the description and parameters is exactly what the engine sends the model; a test keeps the two equal. So reading a tool here is reading what your agent's model will read.

### Tool families

The engine runs more than 110 tools in 31 families: files, shell, background jobs, terminals, code, notebooks, web (search and fetch), browser, computer (desktop control), agents (subagents and messages), a team task board, workflows, research, planning, goals, asking the user, shared memory, schedules, language servers, knowledge (search by meaning), past sessions, repositories, MCP, media (images, audio, video), rendering (charts and pages), office documents, skills, context, worktrees, Unreal Editor, and [pull requests](pull-requests.md). The [tool reference](../engine/docs/tools.md) lists every tool and what it needs.

Some tools need more than being listed in an agent:

- tools that act on other agents (`subagent`, `send_message`, `memory_read`…) are given as the agent's [swarm](swarms.md) allows;
- tools that need a non-chat model (embeddings, images, video, speech, transcription) need that model set in the [harness's models for other jobs](harnesses.md#models-for-other-jobs);
- some are offered only when a harness option turns their feature on, such as scheduled tasks or web search.
- the browser tools need Chrome or Chromium on this machine. With them an agent uses a page as you do, with the mouse, the wheel, and any key of the keyboard, pressed or held; it can keep a screenshot as a PNG file in the run's folder, for you or for another agent to open. An agent whose model takes no images cannot look at a screenshot, but can keep one;
- the pull request tools need `git` on this machine and a run environment that is a git repository; the harness's **Pull requests** options say where their records and branches go ([Pull requests](pull-requests.md));
- the five tools a [Kanban board](boards.md) gives its teams (`board_read`, `ticket_create`, `ticket_note`, `ticket_finish`, `ticket_ask`) are not in the library and are in no agent's list: the board gives them to the lead of each team it calls, for the ticket it called it on.

A tool that cannot be offered in a run is left out, and the run's journal says which and why.

What LittleWhale keeps inside an agent's folder, the `.littlewhale` folder (the home and temporary folder of the commands the agent runs, LittleWhale's own records), is not your project's ([what it holds](data.md#in-the-folder-agents-work-in)): `glob` never lists it, so its list and its limit of 100 paths cover your project's files only.
