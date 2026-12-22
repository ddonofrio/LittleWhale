# LittleWhale user guide

This guide explains how to use LittleWhale from its Web interface: how to start it, connect a model, build a workflow (by hand or with the Workflow Wizard), run it, read what happened, have teams of agents work a Kanban board, and train an agent for the model it runs on. It is written for people who use LittleWhale. Developers who embed the engine or change the code should read [`engine/README.md`](../engine/README.md) and [`web/README.md`](../web/README.md) instead, and the rules for changing that code in [`engine/DEVELOPMENT.md`](../engine/DEVELOPMENT.md) and [`web/DEVELOPMENT.md`](../web/DEVELOPMENT.md).

To change this guide, read [DEVELOPMENT.md](DEVELOPMENT.md): which page a change updates, and how the guide is written.

## Start here

1. [Quick start](quick-start.md): install, open the desktop, connect a provider, and run your first workflow in a few minutes.
2. [Concepts](concepts.md): the words LittleWhale uses (prompt, tool, agent, swarm, harness, workflow, run, environment, board, ticket, training) and how they fit together.

## The interface, element by element

| Page | What it covers |
|---|---|
| [Desktop and My Little Whale](desktop.md) | The desktops and how to go between them, their icons and menus, windows, the My Little Whale window, its sidebar, Favorites, and the Workspace overview |
| [Mini Coder](mini-coder.md) | The coding assistant of User View: its chat, choosing its provider and model, starting a new chat, and where its work is |
| [Inference providers and models](providers-and-models.md) | Adding a provider, online and offline status, the Models view, and each model's sampling settings |
| [Prompt and tool libraries](libraries.md) | Browsing the prompts and tools agents are built from, and what each tool window tells you |
| [Agents](agents.md) | An agent's name, descriptions, models, reasoning effort, prompts, and tools |
| [Swarms](swarms.md) | Agents that work together: who starts, subagents, messages, model switching, and shared memory |
| [Harnesses](harnesses.md) | How a swarm runs: presets, every option group, models for other jobs, and MCP servers |
| [Workflows](workflows.md) | The canvas: harness and user nodes, the start, arrows, and end users |
| [Workflow Wizard](workflow-wizard.md) | Building a complete workflow from a goal with an agent |
| [Kanban boards](boards.md) | Boards whose teams take stories column by column: the Kanban view, the board's window, tickets, the teams, the human in the loop, settings, and what a board writes |
| [Agent training](agent-training.md) | Training one agent of a workflow for one model: the set-up, the one button, what happens when you press Train, the sheet, when a training applies, its marks, and problem sets |
| [Self-Improvement](self-improvement.md) | The predefined board on which LittleWhale's own teams improve its code, each story waiting for your approval |
| [Pull requests](pull-requests.md) | Changes agents given the pull request tools publish for your review: where their branches and records are, how to review and merge them with git, how their states follow, and their options |
| [Runs](runs.md) | Launching a run, its environment and log group, and the run canvas: journal, workflow, properties, approvals, questions, file changes |
| [Schedules and logs](schedules-and-logs.md) | Tasks your agents schedule, and what each run writes to disk |

## Reference

| Page | What it covers |
|---|---|
| [The maxims LittleWhale is built by](maxims.md) | The eight design maxims, each with its sources and what speaks against it. Read it before you design or change an agent, a team, a board, a prompt, or a tool's description |
| [Data and settings on disk](data.md) | Where LittleWhale keeps your providers, items, runs, and logs, and how to reset it |
| [Troubleshooting](troubleshooting.md) | Common problems and what to do about them |
| [Option reference](../engine/docs/options.md) | Every harness option, with each preset's value (generated from the code) |
| [Tool reference](../engine/docs/tools.md) | Every tool the engine runs, by family, with what it needs (generated from the code) |

## Status

LittleWhale is developed and tested on macOS. Linux and Windows are untested, and control of the desktop works on macOS only.
