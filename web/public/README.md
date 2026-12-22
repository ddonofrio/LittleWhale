# The browser side of LittleWhale Web

This folder holds everything the browser loads: the page, its styles, the artwork, and one module per view, window, or rule. [`../server.mjs`](../server.mjs) serves it at `/`, and the modules import each other by absolute path (`/api.js`), with no build step. Some modules hold rules the server uses too; they touch no page, so the server and the tests import them as they are.

What each piece does for a user, and the API it calls, is in [the Web interface's README](../README.md); its [Desktop](../README.md#desktop) table names the file of each piece. To change what is here, read [DEVELOPMENT.md](../DEVELOPMENT.md).

## Layout

Each line is taken from the module's first comment, or from its code where it has none (`index.html`, `desktop.css`, `workspace-sidebar.js`).

### The page and its look

| File | What it holds |
|---|---|
| [`index.html`](index.html) | The page: the wallpaper's canvas, the desktops' element, the stylesheets, and the two modules that start everything, `wallpaper.js` and `start.js` |
| [`desktop.css`](desktop.css) | The palette ([Palette](../README.md#palette)) and the look of the desktops and their switcher, icons, windows, and views |
| [`boards.css`](boards.css) | The look of the Kanban view, a board's window, a ticket's window, and a board's settings |
| [`training.css`](training.css) | The look of the Agent training view and a training's window |
| [`run-plan.css`](run-plan.css) | The look of a run's plan, in the journal and in a chat, and of what the planners did, in the journal |
| [`wallpaper.js`](wallpaper.js) | The desktop wallpaper: `assets/LittleWhale.svg` as animated ASCII on a canvas |
| `assets/` | The LittleWhale artwork: the mascot and the logos ([Brand assets](../README.md#brand-assets)) |

### The desktops and their windows

| File | What it holds |
|---|---|
| [`start.js`](start.js) | What the page starts with: the desktops from left to right, the one shown first, and the control between them |
| [`desktops.js`](desktops.js) | The desktop manager: an ordered row of desktops, one shown at a time, each with its own windows and focus |
| [`desktop-switcher.js`](desktop-switcher.js) | The control that goes between the desktops: dots on the top edge that open into their names, and the keys |
| [`user-view.js`](user-view.js) | User View, the desktop LittleWhale opens on: the capabilities ready to use, each an icon |
| [`desktop.js`](desktop.js) | Advanced View: shortcuts that open with a click and move by dragging, and an icon for each run in progress |
| [`window.js`](window.js) | Desktop windows: a panel that opens from an icon, drags by its bar, resizes by its right and bottom edges, and closes |
| [`menu.js`](menu.js) | Context menus that open at the pointer and close on the next click elsewhere |
| [`dialog.js`](dialog.js) | A yes-or-no question in a modal dialog over the desktop, with an optional checkbox |
| [`my-little-whale.js`](my-little-whale.js) | The My Little Whale window: a sidebar of locations beside the selected location's view; its `LOCATIONS` list names each location and the function that draws its view |
| [`workspace-sidebar.js`](workspace-sidebar.js) | My Little Whale's sidebar: Workspace, Favorites, and the location groups, with reordering and the favorites' menus |
| [`workspace.js`](workspace.js) | The Workspace overview: the wizard, the Self-Improvement board, workflows, recent runs, and scheduled tasks together |
| [`finder-items.js`](finder-items.js) | Collection tiles that open with a click, a tap, or the keyboard, and reordering by dragging |

### Controls the views share

| File | What it holds |
|---|---|
| [`api.js`](api.js) | Requests to the server's JSON API |
| [`search-select.js`](search-select.js) | A searchable selector: chosen options as chips, then a search box whose matches list below it, grouped |
| [`folder-picker.js`](folder-picker.js) | A folder field with Browse…, which walks the machine's folders a level at a time |
| [`library-view.js`](library-view.js) | A library view like a Finder window, with a path bar: what the Prompts and Tools views share |
| [`builtin-items.js`](builtin-items.js) | The folders of predefined items in the Agents, Swarms, Harnesses, Workflows, and Kanban views |
| [`markdown.js`](markdown.js) | Markdown as the agents write it, turned into elements without parsing HTML |
| [`chart-svg.js`](chart-svg.js) | A chart drawn as SVG from a Chart.js configuration, which runs nothing |
| [`show-page.js`](show-page.js) | A page a harness showed, drawn only in a sandboxed iframe |
| [`live-thread.js`](live-thread.js) | A chat's thread drawn again without taking out of the page what is live in it, such as a game's frame |
| [`run-pictures.js`](run-pictures.js) | The pictures a run's agents were shown, as thumbnails in its journal, and the window that opens one |
| [`pictures.js`](pictures.js) | Which pictures a tool's result holds, and how the journal groups them; no DOM, shared with the server |
| [`run-shown.js`](run-shown.js) | What a harness shows in a run's chat: files with their links, charts, and pages, shared by every chat of a run |
| [`arrows.js`](arrows.js) | The path of an arrow between two boxes, shared by the workflow's canvas and the run's |

### The views of My Little Whale

| File | What it holds |
|---|---|
| [`providers.js`](providers.js) | The Inference Providers view and a provider's form |
| [`models.js`](models.js) | The Models view: vendors or providers as folders; a model opens its settings |
| [`model-settings.js`](model-settings.js) | A model's settings, its sampling and how it reasons, in their own window |
| [`prompts.js`](prompts.js) | The Prompts view: the prompt library as folders and prompts, and a prompt's window |
| [`tools.js`](tools.js) | The Tools view: the tool library as folders and tools, and a tool's window |
| [`agents.js`](agents.js) | The Agents view and an agent's form |
| [`swarms.js`](swarms.js) | The Swarms view and a swarm's form |
| [`harnesses.js`](harnesses.js) | The Harnesses view and a harness's form, with its options in two panes |
| [`harness-tools.js`](harness-tools.js) | Two sections of a harness's form: its models for other jobs and its MCP servers |
| [`workflows.js`](workflows.js) | The Workflows view and a workflow's canvas |
| [`workflow-model.js`](workflow-model.js) | A workflow's Model option, as a field in the run window and in the workflow's Options |
| [`schedules.js`](schedules.js) | The Schedules location and the scheduled tasks Workspace shows, read from the engine |
| [`wizard.js`](wizard.js) | The Workflow Creator Wizard's window: its Model and Workflow steps |

### Runs

| File | What it holds |
|---|---|
| [`runs.js`](runs.js) | The Runs view and a workflow's run window: Launch, Pause, Restart, View, and Stop |
| [`run-view.js`](run-view.js) | A run's canvas: the journal, the workflow with each harness's tree of agents, and the properties of what is selected |
| [`run-chat.js`](run-chat.js) | The chat a run and the wizard share: messages, approvals and questions, the queue, and the composer |
| [`run-plan.js`](run-plan.js) | The plan section of a run, above the messages of the journal and in a line above a chat's: it loads the plan tree, draws it, and keeps what the user opened |
| [`planner-item.js`](planner-item.js) | What the planners did, drawn as entries of the journal: reviews with their thoughts folded, and what the rules did |
| [`run-controls.js`](run-controls.js) | What a user does to a live harness from its properties, and what each of its turns changed |
| [`run-trace.js`](run-trace.js) | A harness node's trace, laid out like DeepSeek Harness's, and the window that shows one file of a run's environment |
| [`agent-tree.js`](agent-tree.js) | How a run's canvas lays out the agents of its harnesses in its empty space, with no DOM |
| [`trace.js`](trace.js) | A harness node's trace as a tree of sessions, turns, and steps, with no DOM |

### Kanban

| File | What it holds |
|---|---|
| [`boards.js`](boards.js) | The Kanban view: Add Board, the predefined boards, and the user's own, each with its summary |
| [`board-view.js`](board-view.js) | A board's window: its columns and cards, its status line, and its bar |
| [`ticket-view.js`](ticket-view.js) | A ticket's window: its fields, the actions the rules allow, its description, links, notes, and calls |
| [`board-settings.js`](board-settings.js) | A board's settings window, and a new board's |
| [`board-models.js`](board-models.js) | The form of a board's models: one model for every team, and Override the model per team; before a board whose teams lack one, and in its settings |
| [`board-display.js`](board-display.js) | What the Kanban views show, as plain functions the tests check without a DOM; it decides nothing |
| [`board-client.js`](board-client.js) | What the Kanban windows ask of the server, and the polling of a board's tickets |
| [`self-improvement.js`](self-improvement.js) | The Self-Improvement desktop icon, which opens its board and says when the board is at work |

### Agent training

| File | What it holds |
|---|---|
| [`trainings.js`](trainings.js) | The Agent training view: New Training, the person's trainings, the predefined ones, each with its line and status dot; and the desktop icon's action |
| [`training-window.js`](training-window.js) | A training's window: the cards of its set-up, the preview with the one button, the live panel while it trains, and the frozen sheet |
| [`training-display.js`](training-display.js) | What the view and the window show, as plain functions without DOM: what the button says is missing, the preview, a training's line (which the server writes with it too), the charts, the rounds, and the sheet's sentences |
| [`training-mark.js`](training-mark.js) | The dumbbell marks, drawn: what is trained, on tiles and in an agent's window, and the yellow one beside a model a workflow has no training for |
| [`training-mark-rule.js`](training-mark-rule.js) | The rule of the marks, without DOM: whether a workflow is trained for a model, what an agent or a workflow is trained for, a workflow's trainings, and what its delete asks |

### Rules shared with the server

These modules touch no page; [`../server.mjs`](../server.mjs) or its modules import them too.

| File | What it holds |
|---|---|
| [`agent.js`](agent.js) | An agent's prompts: library prompts, sections of them, and texts of its own, joined in order |
| [`swarm.js`](swarm.js) | A swarm's definition, the tools each of its agents needs, and which agents it may launch |
| [`harness.js`](harness.js) | A harness's saved shape: its swarms and a value for every engine option |
| [`harness-options.js`](harness-options.js) | What the harness form computes from the engine's option registry |
| [`workflow.js`](workflow.js) | A workflow's definition and its limits |
| [`run.js`](run.js) | A run of a workflow, and whose turn it is |
| [`plan-outline.js`](plan-outline.js) | What the plan section of a run shows of a plan tree: what is in sight, what is folded, and the agents under each task, with no DOM |
| [`planner-acts.js`](planner-acts.js) | What a planner did, from its records in a trace: the entries of the journal, and which records they are |
| [`trace-stats.js`](trace-stats.js) | The tree of a harness node's agents and the statistics of their model calls |
| [`board.js`](board.js) | A Kanban board's rules: a definition checked, and every change to its tickets decided by `apply` |
| [`provider-catalog.js`](provider-catalog.js) | The inference providers DeepSeek Harness supports |
| [`reasoning-effort.js`](reasoning-effort.js) | The scale of reasoning-effort levels and the level a model starts at |
| [`model-reasoning.js`](model-reasoning.js) | What a model's settings window says of how the model reasons, and the choices to declare it |
| [`model-key.js`](model-key.js) | A model's key, vendor and id without the provider: what makes two listed models one model, and matches a training to its model |
| [`favorites.js`](favorites.js) | The locations that can be favorites, their groups, and the default favorites |

## Adding a module

- **A desktop**: a module here that exports the function drawing it in the element it is given, and an entry in `DESKTOPS` in [`start.js`](start.js) at its place in the row. What User View offers is an entry of `CAPABILITIES` in [`user-view.js`](user-view.js), drawn as an icon.
- **A view of My Little Whale**: a module here that exports the function drawing it; an entry in `LOCATIONS` in [`my-little-whale.js`](my-little-whale.js) (its id, label, icon, and view function, and a title and description when it has them), with its icon in `ICONS` there if it is a new one; and its id in a group of `LOCATION_GROUPS` in [`favorites.js`](favorites.js), which is what puts it in the sidebar ([`workspace-sidebar.js`](workspace-sidebar.js) draws one button per id there) and lets it be a favorite.
- **A rule the server uses too**: a module with no DOM, imported by the server as `./public/<name>.js`, so the tests can check it directly.
- **Any module**: a first comment that says what it is, a row in the table of its group above, and a row in the [Desktop](../README.md#desktop) table when it is a piece of the interface.
