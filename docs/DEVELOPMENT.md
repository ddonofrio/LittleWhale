# Maintaining this guide

How the user guide is kept true: which page a change updates, and how a page is written. How a change and its pull request are made is in the root [DEVELOPMENT.md](../DEVELOPMENT.md).

This guide describes the present: what a user sees and does now. A change to the code that alters it updates the matching page in the same commit, as [AGENTS.md](../AGENTS.md) requires.

| When a change touches | Update |
|---|---|
| Installing, starting, the first steps | [quick-start.md](quick-start.md) |
| A new kind of item, or how items relate | [concepts.md](concepts.md) |
| The desktops, the desktop switcher, User View, icons and menus, windows, My Little Whale's sidebar, Favorites, Workspace, collection views | [desktop.md](desktop.md) |
| Mini Coder: its shortcut, its chat window, its provider and model controls | [mini-coder.md](mini-coder.md) |
| Providers, the provider catalog, the Models view, sampling settings | [providers-and-models.md](providers-and-models.md) |
| The Prompts or Tools views, a tool window, a tool family | [libraries.md](libraries.md) |
| The agent form | [agents.md](agents.md) |
| The swarm form, subagents, messaging, shared memory | [swarms.md](swarms.md) |
| The harness form, a preset, an option group, a feature (added, removed, or renamed), permission modes, compaction strategies | [harnesses.md](harnesses.md) |
| The workflow canvas, how a run follows arrows | [workflows.md](workflows.md) |
| The Workflow Wizard | [workflow-wizard.md](workflow-wizard.md) |
| The Kanban view, a board's window, its settings, a ticket's window, the predefined boards and their teams, what a board writes | [boards.md](boards.md) |
| Agent training: its view, its window and the sheet, the marks of what is trained, a workflow's trainings, problem sets, the predefined trainings | [agent-training.md](agent-training.md) |
| Self-Improvement: its board, its Product manager team, its desktop icon | [self-improvement.md](self-improvement.md) |
| Internal pull requests: the pull request tools, their records and branches, the Pull requests feature's options | [pull-requests.md](pull-requests.md) |
| The run window, the run canvas, the journal, properties, approvals, questions, what tools show | [runs.md](runs.md) |
| Scheduled tasks, the Schedules view, log files | [schedules-and-logs.md](schedules-and-logs.md) |
| A file in the home folder, a reset | [data.md](data.md) |
| A new error a user meets, or a fix for a known one | [troubleshooting.md](troubleshooting.md) |
| A design maxim, or how LittleWhale follows one | [maxims.md](maxims.md) |

Rules:

- Write for a user of the Web interface: name buttons and fields as the interface labels them, in **bold**, and explain what they do, not how they are built. Implementation and API details belong in [`web/README.md`](../web/README.md) and [`engine/docs`](../engine/docs).
- Do not copy the generated references: link [options.md](../engine/docs/options.md) and [tools.md](../engine/docs/tools.md) for every option and tool. The guide lists features and families by name; adding, removing, or renaming one updates that list.
- English, plain words, complete sentences, present tense.
- A new page is added to the table above and to the tables of [README.md](README.md). `npm test` fails on a relative link of the guide that leads nowhere.
