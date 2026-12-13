# LittleWhale user guide

This guide explains how to use LittleWhale from its Web interface: how to start it, connect a model, build a workflow (by hand or with the Workflow Wizard), run it, read what happened, and have teams of agents work a Kanban board. It is written for people who use LittleWhale. Developers who embed the engine or change the code should read [`engine/README.md`](../engine/README.md) and [`web/README.md`](../web/README.md) instead.

## Start here

1. [Quick start](quick-start.md): install, open the desktop, connect a provider, and run your first workflow in a few minutes.
2. [Concepts](concepts.md): the words LittleWhale uses (prompt, tool, agent, swarm, harness, workflow, run, environment, board, ticket) and how they fit together.

## The interface, element by element

| Page | What it covers |
|---|---|
| [Desktop and My Little Whale](desktop.md) | The desktop, its icons and menus, windows, the My Little Whale window, its sidebar, Favorites, and the Workspace overview |
| [Inference providers and models](providers-and-models.md) | Adding a provider, online and offline status, the Models view, and each model's sampling settings |
| [Prompt and tool libraries](libraries.md) | Browsing the prompts and tools agents are built from, and what each tool window tells you |
| [Agents](agents.md) | An agent's name, descriptions, models, reasoning effort, prompts, and tools |
| [Swarms](swarms.md) | Agents that work together: who starts, subagents, messages, model switching, and shared memory |
| [Harnesses](harnesses.md) | How a swarm runs: presets, every option group, models for other jobs, and MCP servers |
| [Workflows](workflows.md) | The canvas: harness and user nodes, the start, arrows, and end users |
| [Workflow Wizard](workflow-wizard.md) | Building a complete workflow from a goal with an agent |
| [Kanban boards](boards.md) | Boards whose teams take stories column by column: the Kanban view, the board's window, tickets, the teams, the human in the loop, settings, and what a board writes |
| [Self-Improvement](self-improvement.md) | The predefined board on which LittleWhale's own teams improve its code, each story waiting for your approval |
| [Pull requests](pull-requests.md) | Changes agents given the pull request tools publish for your review: where their branches and records are, how to review and merge them with git, how their states follow, and their options |
| [Runs](runs.md) | Launching a run, its environment and log group, and the run canvas: journal, workflow, properties, approvals, questions, file changes |
| [Schedules and logs](schedules-and-logs.md) | Tasks your agents schedule, and what each run writes to disk |

## Reference

| Page | What it covers |
|---|---|
| [Data and settings on disk](data.md) | Where LittleWhale keeps your providers, items, runs, and logs, and how to reset it |
| [Troubleshooting](troubleshooting.md) | Common problems and what to do about them |
| [Option reference](../engine/docs/options.md) | Every harness option, with each preset's value (generated from the code) |
| [Tool reference](../engine/docs/tools.md) | Every tool the engine runs, by family, with what it needs (generated from the code) |

## Maintaining this guide

This guide describes the present: what a user sees and does now. A change to the code that alters it updates the matching page in the same commit, as [AGENTS.md](../AGENTS.md) requires.

| When a change touches | Update |
|---|---|
| Installing, starting, the first steps | [quick-start.md](quick-start.md) |
| A new kind of item, or how items relate | [concepts.md](concepts.md) |
| The desktop, its icons and menus, windows, My Little Whale's sidebar, Favorites, Workspace, collection views | [desktop.md](desktop.md) |
| Providers, the provider catalog, the Models view, sampling settings | [providers-and-models.md](providers-and-models.md) |
| The Prompts or Tools views, a tool window, a tool family | [libraries.md](libraries.md) |
| The agent form | [agents.md](agents.md) |
| The swarm form, subagents, messaging, shared memory | [swarms.md](swarms.md) |
| The harness form, a preset, an option group, a feature (added, removed, or renamed), permission modes, compaction strategies | [harnesses.md](harnesses.md) |
| The workflow canvas, how a run follows arrows | [workflows.md](workflows.md) |
| The Workflow Wizard | [workflow-wizard.md](workflow-wizard.md) |
| The Kanban view, a board's window, its settings, a ticket's window, the predefined boards and their teams, what a board writes | [boards.md](boards.md) |
| Self-Improvement: its board, its Product manager team, its desktop icon | [self-improvement.md](self-improvement.md) |
| Internal pull requests: the pull request tools, their records and branches, the Pull requests feature's options | [pull-requests.md](pull-requests.md) |
| The run window, the run canvas, the journal, properties, approvals, questions, what tools show | [runs.md](runs.md) |
| Scheduled tasks, the Schedules view, log files | [schedules-and-logs.md](schedules-and-logs.md) |
| A file in the home folder, a reset | [data.md](data.md) |
| A new error a user meets, or a fix for a known one | [troubleshooting.md](troubleshooting.md) |

Rules:

- Write for a user of the Web interface: name buttons and fields as the interface labels them, in **bold**, and explain what they do, not how they are built. Implementation and API details belong in [`web/README.md`](../web/README.md) and [`engine/docs`](../engine/docs).
- Do not copy the generated references: link [options.md](../engine/docs/options.md) and [tools.md](../engine/docs/tools.md) for every option and tool. The guide lists features and families by name; adding, removing, or renaming one updates that list.
- English, plain words, complete sentences, present tense.
- A new page is added to the tables above and to this page's index. `npm test` fails on a relative link of the guide that leads nowhere.

## Status

LittleWhale is developed and tested on macOS. Linux and Windows are untested, and control of the desktop works on macOS only.
