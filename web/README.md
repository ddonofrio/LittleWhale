# LittleWhale Web

LittleWhale opens on a desktop with an animated ASCII whale. Open **My Little Whale** to browse the workspace, follow runs, and review scheduled tasks. The **Workflow Wizard** also has its own desktop shortcut.

Run it from the repository root:

```sh
npm run start:web
```

It serves on `http://127.0.0.1:5173`; set `HOST` or `PORT` to change that. `npm test` runs the tests in [`tests/`](tests) with Node's test runner; `npm run test:e2e` also runs [`tests/e2e/`](tests/e2e), which launch a run on the real server and engine against the engine's scripted model.

This README is for developers. What a user sees and does is described in the [user guide](../docs/README.md): a change to a view, a form, a button, or a default updates the matching page of the guide in the same commit ([which page](../docs/README.md#maintaining-this-guide)).

## Desktop

| Piece | File | What it does |
|---|---|---|
| Wallpaper | [`public/wallpaper.js`](public/wallpaper.js) | Draws the mascot from [`public/assets/LittleWhale.svg`](public/assets/LittleWhale.svg) as animated ASCII on the dark background |
| Icons | [`public/desktop.js`](public/desktop.js) | A click, tap, Enter, or Space opens a shortcut. Dragging moves it and saves its position. A right click on an icon offers **Open**; on My Little Whale also **Reset to Factory Defaults**, which asks first and then has the server stop every run and delete everything in the LittleWhale home folder but `providers.json`, or that too when **Delete providers also** is ticked (unticked by default); on a run's icon also the buttons its run window has on: **View**, **Pause** (or **Resume**), **Restart**, and **Stop**. A right click on the empty desktop opens the desktop menu. A new icon takes the first free place of the grid, filling each column top to bottom and then the next one to the right; a place is free when no icon, moved or not, covers it |
| Menus | [`public/menu.js`](public/menu.js) | A context menu opens at the pointer and closes on Escape or a click elsewhere. The desktop menu has **Arrange Icons**, which puts every icon back on the grid, the runs' in the order they started |
| Windows | [`public/window.js`](public/window.js) | Windows drag by their title bar, resize at their right and bottom edges, and close with their button or Escape. They fill the screen on phones |
| My Little Whale | [`public/my-little-whale.js`](public/my-little-whale.js) | The [workspace overview](public/workspace.js) keeps the wizard, saved workflows, recent runs, and schedules together. Workspace stays at the top of the sidebar. In narrow windows the location button opens that sidebar |
| Inference Providers | [`public/providers.js`](public/providers.js) | The Inference Providers view: **Add Provider**, then each saved provider as an icon with a status dot. See [Inference providers](#inference-providers) |
| Models | [`public/models.js`](public/models.js) | The Models view: the models of the online providers, grouped by vendor or by provider. See [Models](#models) |
| Model settings | [`public/model-settings.js`](public/model-settings.js) | A model's sampling settings window. See [Model settings](#model-settings) |
| Prompts | [`public/prompts.js`](public/prompts.js) | The Prompts view and a prompt's window. See [Prompts](#prompts) |
| Tools | [`public/tools.js`](public/tools.js) | The Tools view and a tool's window. See [Tools](#tools) |
| Agents | [`public/agents.js`](public/agents.js) | The Agents view and an agent's form. See [Agents](#agents) |
| Swarms | [`public/swarms.js`](public/swarms.js) | The Swarms view and a swarm's form. See [Swarms](#swarms) |
| Swarm definition | [`public/swarm.js`](public/swarm.js) | What a swarm holds and the tools it asks of its agents, shared by the server and the browser |
| Harnesses | [`public/harnesses.js`](public/harnesses.js) | The Harnesses view and a harness's form. See [Harnesses](#harnesses) |
| Harness definition | [`public/harness.js`](public/harness.js), [`public/harness-options.js`](public/harness-options.js), [`public/harness-tools.js`](public/harness-tools.js) | What a harness holds: its swarms, a value for every engine option, its models for other jobs, and its MCP servers; what the form computes from the engine's option registry (the nearest preset, what changed, searching, `when`, agents' own values, the control of each kind, what a live harness offers); and the form's sections for models and MCP servers |
| Runs | [`public/runs.js`](public/runs.js), [`runs-api.mjs`](runs-api.mjs) | The Runs view, a workflow's run window, and a run's canvas with its chat. See [Runs](#runs) |
| Run definition | [`public/run.js`](public/run.js) | What a run holds and whose turn it is, shared by the server and the browser |
| Run chat | [`public/run-chat.js`](public/run-chat.js), [`public/markdown.js`](public/markdown.js) | The chat a run and the wizard share: messages rendered as Markdown with their attachments, the approvals and questions harnesses ask with a button for each choice, the composer with its attachments, its commands after `/`, and its stop button, and the queued messages with Steer and Delete |
| Run controls | [`public/run-controls.js`](public/run-controls.js) | What a user does to a live harness from its properties, and what each of its turns changed. See [Runs](#runs) |
| Schedules | [`public/schedules.js`](public/schedules.js) | Lists tasks scheduled by agents and feeds the summary in Workspace. See [Schedules](#schedules) |
| Workflow Creator Wizard | [`public/wizard.js`](public/wizard.js), [`wizard-api.mjs`](wizard-api.mjs) | The wizard's desktop icon and window, and the agent that builds a workflow. See [Workflow Creator Wizard](#workflow-creator-wizard) |
| Predefined items | [`builtins.mjs`](builtins.mjs), [`public/builtin-items.js`](public/builtin-items.js) | The agents, swarms, harnesses, and workflows that come with LittleWhale, from [`../agents`](../agents/README.md), [`../swarms`](../swarms/README.md), [`../harnesses`](../harnesses/README.md), and [`../workflows`](../workflows/README.md); LittleWhale's own under `littlewhale/` and other projects' under `vendor/<project>/`; the LittleWhale and Vendor folders that show them in their views |
| Runtime | [`harness-definition.mjs`](harness-definition.mjs), [`run-nodes.mjs`](run-nodes.mjs), [`trace-log.mjs`](trace-log.mjs) | Runs harness nodes on the engine: a saved harness becomes an engine definition, each harness node of a run an engine node, and its events the node's trace. See [The runtime](#the-runtime) |
| Search select | [`public/search-select.js`](public/search-select.js) | A searchable selector: chips for what is chosen, a search box, and grouped matches |
| API requests | [`public/api.js`](public/api.js) | JSON requests to the server |
| Library views | [`public/library-view.js`](public/library-view.js) | What the Prompts and Tools views share: folders, the path bar, and prompt text with a Copy button |
| Libraries | [`library.mjs`](library.mjs), [`prompt-library.mjs`](prompt-library.mjs), [`tool-library.mjs`](tool-library.mjs) | Server side: list the folders and items of [`../prompts`](../prompts/README.md) and [`../tools`](../tools/README.md), and read one item; a tool comes with its prompts |
| Tool consolidation | [`tool-consolidation.mjs`](tool-consolidation.mjs), [`engine-tools.mjs`](engine-tools.mjs) | Server side: move saved agents' tool paths to the tools kept one per job ([`../tools/consolidation.json`](../tools/consolidation.json)); ask the engine which tools it runs and what they need |
| View icons | [`public/finder-items.js`](public/finder-items.js) | Collection tiles open with a click, tap, Enter, or Space. Dragging reorders saved items |
| Unsloth sampling | [`unsloth-sampling.mjs`](unsloth-sampling.mjs) | Server side: Unsloth Studio's recommended sampling settings for a model, from [`unsloth-sampling.generated.json`](unsloth-sampling.generated.json) |
| Model listing | [`model-listing.mjs`](model-listing.mjs) | Server side: checks whether a provider is connected, reads its model listing, and describes each model in one shape |
| Provider catalog | [`public/provider-catalog.js`](public/provider-catalog.js) | The providers DeepSeek Harness supports, shared by the server and the browser |
| Styles | [`public/desktop.css`](public/desktop.css) | The palette and the look of icons and windows |

Right-click the desktop and choose **Arrange Icons** to restore the default layout. Windows close with **Escape** and return keyboard focus to the control that opened them when it is still available.

**Favorites** starts expanded directly below Workspace. Its default shortcuts are Providers, Models, Prompts, Tools, Agents, Swarms, Harnesses, Workflows, Runs, and Logs, in that order. **Build**, **Library**, **Connections**, and **Activity** start collapsed below it. Activity includes Runs, Schedules, and Logs.

Drag a favorite by its name or grip to reorder it. To add a location, open its category and click the star or drag it into Favorites. Clicking the star again removes the shortcut. Right-click a location or open a favorite's grip menu for the same actions. The menu also offers **Move Up** and **Move Down**. On a narrow window, the location button opens the same sidebar.

## Inference providers

Choose **Add Provider** to open a searchable directory with **Custom Provider** first and the supported providers in alphabetical order. Opening one shows its form (name, base URL, API key, and the protocol for a custom provider). **Save provider** and the close button save the form. **Cancel** discards a new provider, and **Delete** removes an existing one.

Saved providers follow Add Provider in the view, in the order the user left them:

- Opening a provider shows its form again, with **Save provider** and **Delete** actions.
- A right click offers **Delete**.
- Dragging a provider moves it among the others; Add Provider stays first.
- A right click on the empty view offers **Sort Alphabetically** and **Sort by Online**, which moves the online providers first and keeps the current order within the online and the offline ones.
- A dot on each icon is green when the provider is connected and gray when it is not; hovering the icon says **Online** or **Offline**. An online provider also shows, in the opposite corner, a badge with the number of models it lists. The view asks again every minute.

A provider is **online** only when a request that needs its key succeeds: its model listing (`GET <base URL>/models` with the protocol's key header), or, for providers whose listing is public or that have no fixed base URL (OpenRouter, Hugging Face, NVIDIA, Cloudflare), an endpoint that checks the key. Without a saved key, the server uses the provider's environment variable, such as `OPENAI_API_KEY`; a provider with neither is offline. Amazon Bedrock, Google Vertex AI, GitHub Copilot, OpenAI Codex, OpenCode, and Typesafe cannot be checked yet, so they always show offline, and hovering says so. A custom provider may have no key, for a local server, and is online when its model listing succeeds.

The [catalog](public/provider-catalog.js) follows the pi-ai provider list in [`vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts`](../vendor/deepseek/packages/llm/llm-pi-ai/src/provider-data.generated.ts); update both together. Provider icons are server racks with the provider's initials on top, not its logo; on an online provider their green and red lights pulse softly, each at its own pace (still when the system asks for reduced motion); a provider that is not online is a darker rack with gray lights that do not move.

## Models

The Models view lists online providers' models in expandable folders. Choose **By vendor** to see a model once under its maker, or **By provider** to see it under each service that offers it. Folders start closed. Searching by folder name, vendor, model name, or model ID opens the matching folders. Clearing the search restores the previous folders. The status bar counts distinct models across providers.

The list aligns names, provider or vendor details, context windows, and output limits in columns. Narrow windows stack those details below the name. The model's input modalities, price per million tokens, and release date appear when available. Hovering over a model shows its description. An unknown token limit appears as “—”.

The vendor comes from the model id's organization prefix (`meta-llama/…`), else from its name (`claude…`, `gpt…`, `qwen…`), else from the listing's `owned_by`; models matching none are under **Other**.

## Model settings

A click on a model (or Enter) opens its sampling settings: **temperature**, **top P**, **top K**, **min P**, and **presence penalty**. Each starts at its **default**, the value [Unsloth Studio](https://github.com/unslothai/unsloth) recommends for the model, shown beside it as "Default", resolved the way Unsloth's Chat UI does (`load_inference_config`):

1. the model's own Unsloth settings file, found by its id or one of Unsloth's aliases for it (`qwen/qwen3-32b` → `unsloth_Qwen3-32B.yaml`);
2. then its family's defaults, the first of Unsloth's family patterns, longest first, found in the id (`qwen2.5-coder:7b` → `qwen2.5-coder`);
3. then Unsloth's `default.yaml`, then Unsloth's fixed fallbacks.

A model several providers serve takes the best match among its ids. The window says whether the defaults are the model's own, its family's, or the general ones. It opens just tall enough for its form, with the same margin below as above, and can be resized. A changed value is highlighted; **Confirm** or the close button saves, and **Reset to Default** puts back the defaults. Only the values that differ from the defaults are saved, in `~/.littlewhale/model-settings.json`, and the model's row then says "custom sampling".

The Unsloth files come from [`vendor/unsloth`](../vendor/unsloth/VENDORED.md). [`scripts/gen-unsloth-sampling.py`](scripts/gen-unsloth-sampling.py) turns them into `unsloth-sampling.generated.json`; after updating them, run from the repository root:

```sh
python3 web/scripts/gen-unsloth-sampling.py
python3 web/scripts/gen-unsloth-sampling.py --check
```

## Prompts

The Prompts view shows the repository's [`prompts`](../prompts/README.md) folder as folders and prompts. **Vendor** holds the prompts DeepSeek Harness, Kilo, and Unsloth Studio send to their models, one folder per project. A path bar above the icons shows the current folder, and a click on one of its names goes back there; a click, tap, or Enter opens a folder in place, and Backspace or Alt+Up goes up. The view remembers its folder while My Little Whale switches locations.

Opening a prompt shows it, read-only, in its own window: its name, its folder, its kind, when it is used, where it was copied from, and its text, with a **Copy** button.

## Tools

The Tools view shows the repository's [`tools`](../tools/README.md) folder the same way, one tool per job: **Vendor** holds the tools kept as DeepSeek Harness, Kilo, or Unsloth Studio define them, one folder per project and, inside, one per category (Files, Shell, Web, Agents, Planning, Memory, Schedule, Code, Media, Computer Use, MCP, Knowledge, Other); **LittleWhale** holds its own tools, the merged ones, and the ones the engine adapts from another project's. [`../engine/docs/provenance.md`](../engine/docs/provenance.md) records why each tool was kept, merged, adapted, or left out. What a tool's window shows of its description and parameters is exactly what the engine sends the model; an engine test holds the library to it ([`../tools/README.md`](../tools/README.md), "What the model is told"). Hovering a tool shows its id, its summary, and whether this installation's engine runs it.

Whether the engine runs a tool comes from the engine itself ([`engine-tools.mjs`](engine-tools.mjs)): on the first request to `/api/tools` the server starts an engine on `~/.littlewhale/engine`, asks it for its tool families (`engine.tools()`), and closes it. A tool that no family lists is not yet runnable. When the engine offers a tool is said in words from the family's declaration: to an agent whose tools list it, and when the family's `when` holds (an option, the agent's swarm, or the client). What a tool needs is checked here where it can be: a program on the PATH, the platform; what depends on the run (the client, a provider, a service's model) is only named. An engine that cannot start (DeepSeek Harness not built) leaves every tool's status unknown, with the reason, until the server restarts.

Opening a tool shows its window: its name and the id the model calls it by, its folder, a summary, whether the engine runs it and in which family, when LittleWhale offers it (**Offered**, from the engine; a LittleWhale file's own `availability` when the engine could not be asked), what it needs and whether this installation has it, for a tool kept as another project defines it when that project offers it (**In DeepSeek Harness**, **In Kilo Code**, **In Unsloth Studio**), whether it is experimental, and where it is defined; then a table of its parameters (name, type, whether required, description, default); then the description the model sees and the system-prompt guidance about the tool, taken from the prompt library, each with a **Copy** button. A prompt's name opens it in its own prompt window.

## Agents

The Agents view works like Inference Providers: **Add Agent** first, then the saved agents in the order the user left them. Opening one shows its form; a right click offers **Duplicate** and **Delete**; dragging moves an agent among the others; a right click on the empty view offers **Sort Alphabetically**. A green dot marks an agent that has a model; one without is dimmed, and hovering it says so, then how many models, prompts, and tools it has. A prompt is not needed: an agent without one runs with its harness's own (`fallbackPrompt`). An incomplete agent is saved all the same.

An agent is:

- a **name** and a **description**, for people;
- a **description for agents**: what the agents of a swarm read, in the tool that launches subagents, when they choose which agent to launch. Left empty, they read the description;
- one or more **models**, each a model of a given provider. The first answers; the others take over, in order, when it fails. A chip's ↑ moves a model up;
- any number of **prompts**, joined in order into its system prompt: prompts of the library, ordered like the models, then any number of texts of its own (**Add Text of Your Own**). A library prompt may be one section of a prompt file, `{"path", "section"}`: the text under that Markdown heading, up to the next heading of its level or higher ([`public/agent.js`](public/agent.js)); its chip reads `<prompt> › <section>`. **Show the system prompt** previews the result;
- any number of **tools** from the tool library. None is needed: without tools the model answers in plain text, which ends its turn. An agent saved with a tool the library no longer keeps ([`../tools/consolidation.json`](../tools/consolidation.json)) has it replaced by the tools that do its job now, each kept once, or dropped when it was left out ([`tool-consolidation.mjs`](tool-consolidation.mjs)); a tool whose file moved, such as one the engine adapts, is the same tool at its new path, without a note; the server does it whenever it reads an agent, the predefined ones included, and when one is saved. The agent's form says once, under its tools, which were replaced or dropped and why: closing the form saves the agent with its new tools;
- a **reasoning effort** for each model, right under its chip in the model list, chosen as Unsloth Studio's Chat does it ([`reasoning-effort.mjs`](reasoning-effort.mjs), [`public/reasoning-effort.js`](public/reasoning-effort.js)). Each model's row lists the levels that model supports (Off when it can be turned off, Minimal, Low, Medium, High, Extra High, Max), with the model's own level marked **(default)** and chosen until another is: Extra High or High for Anthropic, High for OpenAI, else Medium, unless the model names one. Choosing the default level again stores no effort, so the model keeps its own. A model that only turns thinking on and off offers On (default) and, when it can, Off; a model without reasoning says so.

Models, prompts, and tools are picked with searchable selectors. Typing filters the options, every word having to match the name, details, or group; the arrows move through the matches, Enter or a click picks one (after a pick the search stays selected, so typing starts the next one), Escape closes the list, and Backspace in an empty box removes the last choice. Models are grouped by vendor and list each provider that serves them (only online providers' models are offered); prompts list system prompts first, then agent prompts, sections, and the rest; tools are grouped by project and category.

Agents that come with LittleWhale are in folders after Add Agent: LittleWhale's own, such as the Workflow Wizard, in **LittleWhale**; other projects', DeepSeek Harness's, Kilo Code's, and Unsloth Studio's, in **Vendor**, one folder per project ([`../agents/README.md`](../agents/README.md)). Opening a folder shows what it holds, with a path bar to go back ([`public/builtin-items.js`](public/builtin-items.js)). Their form opens read-only, with **Duplicate** to make an agent of one's own from it; the Swarms, Harnesses, and Workflows views do the same with theirs, and their selectors group predefined items by folder.

**Confirm** or the close button saves the agent; a new agent closed as it opened is not created. **Delete** removes it. Agents run inside harnesses, in the [runs](#runs) of workflows.

## Swarms

The Swarms view works like Agents: **Add Swarm** first, then the saved swarms; a right click offers **Duplicate** and **Delete**, dragging reorders, and a right click on the empty view sorts alphabetically. A swarm is one or more agents and what they may do together; one agent is enough, since the swarm completes what that agent can do. Its form holds:

- a **name** and its **agents**, picked in order like an agent's models. Under each agent, **Run when the swarm starts**: the only agent of a swarm always does, and among several at least one does;
- **Let each agent switch its own model, among its own models**: on by default; while no agent has more than one model it shows off and cannot be set, and an agent with a single model never gets the tool;
- **Let each agent set its own reasoning effort**: on by default; while the agents' models offer a single level it shows off and cannot be set;
- **Let agents launch subagents**, off by default, with the agents that can be launched (agents of the swarm, at least one, the first by default), how many subagents run **at the same time** (1), how many the swarm launches **in all**, one after another (4; the harness refuses the next one), and **Let agents stop subagents of the swarm that they did not launch**. An agent always stops the subagents it launched;
- **Let agents send messages to each other**, on by default;
- **Memory**: a table with a row per agent and a column per memory of the swarm, each cell being None, Read, Write, or Read & Write. An agent added to a swarm starts with the most access to every memory. Every agent can list the swarm's agents, running or not, so listing is not in the table.

| Memory | Read | Write |
|---|---|---|
| Full Context | `read_context`: load another agent's whole context as the tool's result. The harness works out first whether it fits: it compacts the reader's conversation when it fits only then, and fails without compacting when it would not fit even then | `write_context`: hand one's own context to another agent; a running agent's conversation is replaced, and one that is not running starts from it when launched. `reset_context` returns an agent to its original context |
| Compacted Context | `read_compacted_context`: the same, compacted into a summary, for when the whole context does not fit | `write_compacted_context`, and `reset_context` |
| Dialogue | `read_dialogue`: the visible conversation, with tool calls named but not shown | None: an agent writes its dialogue by speaking |
| Episodic Memory | `memory_read`: the swarm's key-value memory, which lasts as long as the swarm; readers are told of every change in a swarm message, and new agents start with it | `memory_write`, `memory_delete` |
| Plans | `read_plans`: the other agents' plans and goals | Set one's own, with a planning tool such as `todo_write` |

Each capability works through one tool of the [tool library](../tools/README.md), listed in [`public/swarm.js`](public/swarm.js): setting one's own plan is DeepSeek Harness's `todo_write`; the rest, launching, waiting, stopping, messaging, and listing (`subagent`, `wait_agent`, `interrupt_agent`, `send_message`, `list_agents`) among them, are LittleWhale's own, under `tools/littlewhale`. When a saved swarm asks a tool of an agent that lacks it, a dialog lists the tools by agent and **Add Tools** adds them to those agents. **Confirm** on a saved swarm asks even when nothing changed, since its agents may have.

An agent chooses which agent to launch as DeepSeek Harness and Kilo do it: the launch tool's description lists the launchable agents, one per line, by a code made from the agent's name (`coder-kilo-code`) with its description for agents, and the call names one in a parameter (`agent_preset` in `subagent`, `subagent_type` in `task`). No separate tool lists agent kinds; `list_agents` lists the instances of the run, each with its unique name (the one given at launch, or the agent's code and a number, `coder-kilo-code-1`), its status, and the short description it was launched with. An agent messages a running instance by that name.

The engine's agents family applies a swarm's rules while it runs: instance names, admitting a launch against both limits, who may stop whom, and whether another agent's context fits. Swarms run inside harnesses, in the [runs](#runs) of workflows.

## Harnesses

The Harnesses view works like Swarms: **Add Harness** first, then the saved harnesses; a right click offers **Duplicate** and **Delete**, dragging reorders, and a right click on the empty view sorts alphabetically. A green dot marks a harness that runs at least one swarm. A harness runs one or more swarms: it enforces what each swarm allows and adds options of its own. Its form holds:

- a **name**;
- its **models for other jobs**: for each service the engine knows (embeddings, images, video, speech, transcription, from `engine.services()`), a provider and a model, or None, and under each what it is for and the tools that need it (from each tool's needs in `engine.tools()`). A tool whose service has no model is not offered, and a run says so. A model may be typed or picked from what the provider lists;
- its **MCP servers**: each a name (its tools are `mcp__<name>__<tool>`), a title shown before its tools' descriptions, how it runs (a **local command** with its arguments, one per line, and its folder, the environment's by default; or a **remote address**), **On**, which of the harness's agents are given its tools (**Every agent** by default), and its secrets: environment variables of a local command, headers of a remote address. Secrets are kept apart from the harness, in `~/.littlewhale/mcp-secrets.json`, readable only by the user like `providers.json`; once saved, the form says only that one is set, and a new value replaces it;
- its **swarms**, picked in order. Under each swarm, read-only, what the harness inherits from it and enforces: its agents and which run when it starts, whether agents switch their own model and effort, subagents (which, how many at the same time, how many in all, who stops whom), messages, and the memory table. They are changed in the swarm;
- its **options**: every option of Little Whale Harness, the engine ([`../engine`](../engine/README.md)), whose features declare them with their kind, range, help, and each preset's value. They show in two panes under a bar:
  - the bar holds a search, which filters options by the words of their label, help, feature, and group; **Presets**, a menu of the four presets, each with its line: **LittleWhale** (the default, tuned for small models), **DeepSeek Harness**, **Kilo Code**, and **Unsloth Studio**; a line saying where the values stand, such as "LittleWhale values" or "LittleWhale values, 3 changed": the preset the values are nearest to (the one fewest options differ from, LittleWhale's on a tie) and how many options differ from it; **Changed only**; and **All options**, which also shows the options few users change. A changed option shows even when it is one of those. Choosing a preset sets every option to its values, and drops agents' own values, after asking when any option differed from the nearest preset;
  - the left pane lists the groups, each opening to its features, each with the count of its changed options when there are any. Selecting a group shows its features; selecting a feature shows it alone; a search shows every match across groups;
  - the right pane shows each feature as a block with its title and summary, then its options, one row each: its label, its control, its help in small text under it, and a mark when its value differs from the nearest preset's, which puts that value back on a click and says which on hover. A toggle is a switch, a choice a list, a number a field with **No limit** when the option allows it, a percent a slider, a text a field, a list an editor of lines, and rules a table with a column per field whose rows are added, removed, and moved (a field of a rule: a check box, a list, a number, a text, or items separated by commas). `CONTROLS` and `FIELD_CONTROLS` in [`public/harness-options.js`](public/harness-options.js) name the control of each kind, and a test walks the engine's registry so an option of a kind without one fails it. An option that matters only when another option of its feature has some value is dimmed and cannot be set otherwise, and says which on hover and under its help;
  - a feature with options that may differ per agent has **For each agent**: off, one set of values; on, a tab **Every agent** with all its options, and one tab per agent of the harness's swarms with those options, each "Same as every agent" until set, and **Use every agent's** to go back. Turning it off drops the agents' own values.

**Confirm** or the close button saves; a refused save says why under the options. **Delete** removes the harness. A predefined harness is read-only: its options can be browsed, and **Duplicate** makes one of the user's own. The window opens wide enough for both panes, and remembers the size the user gives it. Everything is reachable by keyboard: the panes' entries and the tabs are buttons (the arrow keys move between tabs), and Enter in a field does not confirm the form.

A harness holds its values, all of them, and no preset: a preset is a set of values applied to the form. An option a later version adds takes LittleWhale's value until the user sets it. The server checks a harness's values, its models for other jobs, and its MCP servers with the engine when it is saved and refuses invalid ones, saying which under the options; a harness incomplete in other ways (no swarm, an agent without a model) is saved all the same. A harness stored in the shape saved before the engine (`preset`, `run`, `compaction`) is converted when it is read: its old preset's values, with each old option at the engine option that does its job now ([`harness-definition.mjs`](harness-definition.mjs), `convertOldHarness`), its pruning of long tool results included, which keeps their head and tail once the context is under pressure; a compaction chosen for each agent gives each agent the values that differ. Every option is described where its feature declares it, under [`../engine/features`](../engine/features/index.mjs). Harnesses run in the [runs](#runs) of workflows, on the engine ([The runtime](#the-runtime)).

## Workflows

The Workflows view works like Harnesses: **Add Workflow** first, then the saved workflows; a right click offers **Duplicate** and **Delete**, dragging reorders, and a right click on the empty view sorts alphabetically. A green dot marks a workflow with at least one harness and a start. A workflow connects harnesses, each with its own configuration: it says where it starts and where each output goes. It opens as a canvas:

- the bar holds its **name**, **Delete**, and **Confirm**; Confirm or the close button saves;
- the palette lists the **ready harnesses** (the ones with a green dot in Harnesses) and the **User**. A click puts one on the canvas in the first free place, and a drag drops it where it is released. A harness or the user may be added any number of times: a node whose name is already taken gets " (1)", " (2)", and so on;
- one node, a harness or the user, is the **start**, marked with a green Start tab. The first node placed is the start; **Set as Start** in another node's right-click menu moves it there, and removing the start passes it to the first node left, so a workflow with nodes always has one;
- nodes move by dragging. A double click, or **Rename** in a node's right-click menu, renames it; a name another node has gets a number too, so every node keeps a name of its own. A renamed harness node still says which harness it is;
- dragging from the handle on a node's right edge to another node draws an arrow: that node's output goes there. Arrows go one way; two nodes may have one arrow each way. A click selects a node or an arrow, and Delete or Backspace removes it; removing a node removes its arrows;
- an arrow from a harness carries its answers. **Carry the Approved Plan** in its right-click menu makes it carry instead the plan the harness hands over when the user approves it with **Start new session** (the engine's plan-mode feature, `plan-handover`): it is stored `{from, to, on: "plan"}` and drawn dashed, and **Carry Answers** turns it back. A plan follows only plan arrows, and an answer only the others ([`public/run.js`](public/run.js), `targetsOf`, `planTargetsOf`); the planner keeps its conversation. A harness without a plan arrow goes on in a new conversation of its own from the plan. Two nodes may have one arrow of each kind.

A user node with no outgoing arrows is an **end**: a harness answer that reaches it finishes the run, and the run window opens with the result. A workflow that should run on its own once launched starts at a harness and ends at such a user.

The predefined workflows show first, in the LittleWhale folder (such as the Workflow Wizard's) and in Vendor (a chat with each other project's harness, and Kilo Plan then Code, whose plan arrow takes Kilo Plan's approved plan to Kilo Code); their canvas is read-only, and the server refuses to change or delete them. [`public/workflow.js`](public/workflow.js) defines a workflow and its limits. The server stores workflows in `workflows.json` and leaves out the nodes of harnesses that no longer exist, with their arrows. [Runs](#runs) launch them.

## Workflow Creator Wizard

The **Workflow Wizard** desktop shortcut and the workspace overview both open the wizard. It builds a workflow from what the user wants, with everything it needs, in two steps and a run:

1. **Model**: the wizard is an agent, so it needs a model. The online providers' models are listed; with none, a notice asks to set up a provider that serves at least one valid LLM, with a button to Inference Providers. A chosen model is checked at once, and the wizard goes on only when it has a **context window of at least 100,000 tokens** and **calls tools**. Both come from the provider's listing (OpenRouter's `supported_parameters`, a `capabilities` list such as LM Studio's or Ollama's `/api/show`); when the listing does not say whether the model calls tools, the server asks it, with the smallest request that offers it a tool: accepted means yes, refused for the tool means no. A model whose answer cannot be confirmed is refused, with the provider's answer, and **Check Again** asks again.
2. **Workflow**: the **main goal** in one line, a **description** of anything that helps, and **LittleWhale's source folder**, filled in with the folder this server runs from. The wizard needs it: it must hold `AGENTS.md` and `web/server.mjs`.

**Start the Wizard** launches a run of the predefined **Workflow Wizard** workflow, which runs the **Workflow Wizard** agent ([`../agents/littlewhale/workflow-wizard/workflow-wizard.json`](../agents/littlewhale/workflow-wizard/workflow-wizard.json), prompt [`../prompts/littlewhale/agents/workflow-wizard/workflow-wizard.md`](../prompts/littlewhale/agents/workflow-wizard/workflow-wizard.md)) on the chosen model. The window closes and the run's canvas opens, as for any run: its chat, the workflow, and the agent's trace, which shows what it thinks and does. The run's desktop icon is a run's like any other. The agent first reads the guide [`../prompts/littlewhale/docs/building-workflows.md`](../prompts/littlewhale/docs/building-workflows.md), which explains each part of a workflow and why it matters, then creates or reuses, in order, prompts, tools, agents, swarms, harnesses, and finally the workflow. It asks the user what it needs: its answer ends its turn, and the canvas opens by itself. Once it has read and looked around, it sends a short summary of its design as a note (`/note`), which shows in the chat as an update, and goes on building without waiting. While a wizard's run is in progress, the Workflow Wizard icon opens its canvas instead of a new wizard.

The run is an ordinary one ([Runs](#runs)): the workflow [`../workflows/littlewhale/workflow-wizard/workflow-wizard.json`](../workflows/littlewhale/workflow-wizard/workflow-wizard.json) holds the user and the predefined **Workflow Wizard** harness, with an arrow each way; it logs to the **Workflow Wizard** log group and works in the **LittleWhale source** environment, whose folder is LittleWhale's source folder; under its DeepSeek Harness values, its tools may read outside that folder but not write. The first message carries the goal and the description; the wizard's id, the API's address, the folder, and the model go to the agent only. It writes prompts and tools in the folder and creates the rest through the API, whose address its shell has in `LITTLEWHALE_URL`. When the workflow exists, it calls `/finish` with its id, which sets the run's outcome; once it has said its last words, the run finishes, its canvas opens with the summary, and the workflow opens on its own canvas, in front of My Little Whale's Workflows view. The chosen model becomes the Workflow Wizard agent's model (kept in `wizard.json`).

| Request | Effect |
|---|---|
| `GET /api/wizard` | `{run, model, folder, minContext}`: the wizard's run in progress, else its latest (`null` when none); the model last chosen; LittleWhale's source folder; 100000 |
| `POST /api/wizard/check` | `{providerId, modelId}` → `{ok, contextWindow, tools, problems, model}` |
| `POST /api/wizard` | Launch its run from `{providerId, modelId, folder, goal, description}` → `{run}`; refused while another is open, or when the model or the folder cannot do |
| `POST /api/wizard/<run id>/note` | The agent tells the user how it is going, `{text}`, and goes on working: the note shows in the chat and ends nothing |
| `POST /api/wizard/<run id>/finish` | The agent says the workflow is ready: `{workflowId}`, of a saved workflow; the run finishes once the agent has answered |

Talking to it, stopping it, and its queue go through the [runs API](#the-runtime).

## Runs

The Runs view lists the workflows, each with a green play button; a dot pulses green on a workflow with a run in progress, and turns amber while that run is paused. Opening a workflow shows its **run window**:

- **Name of the run**: by default the workflow's name and the date and time (`Review 2026-12-09 12:00`).
- **Log group**: where the run will log. By default a new one, named like the run, or a saved one; its name can be changed, which renames a saved one. Logs come later: for now the run only keeps its log group's id.
- **Environment**: the folder the run's agents work in, the only place they may read and write. By default a new one, named like the run, in `~/.littlewhale/environments/<name>`. Its folder can be any folder of the machine, typed or chosen with **Browse…**, and a saved environment can be chosen instead. Typing a new name creates the environment; changing a saved one's name renames it, and renames its folder too while the folder is still where its name put it. The folder is created when it is missing.
- **Launch** starts a run; **Save** applies changed settings to the run in progress (a run moved to another folder starts its harnesses again there, with their conversations); **Pause** and **Resume** hold and release it; **Restart** clears its messages and starts it again from the workflow as it is now; **View** opens its canvas; **Stop** ends it. A workflow has one run in progress at a time; its settings stay editable while it runs.

A run in progress has an icon on the desktop, under My Little Whale, with its state and how long it has run; a click opens the run window. **View** opens the run's canvas ([`public/run-view.js`](public/run-view.js)) in three columns. The side panels resize by dragging their inner edge and fold to a thin bar with their arrow; a bar opens its panel again. At first only the journal is open. The browser remembers the desktop panel layout. In a narrow window, use Journal, Canvas, and Properties to switch views.

- **Left, the journal**, laid out like Unsloth Studio's, the newest first. At the top is what is happening now: what each model is writing, as it writes it (its thinking, its text, and the tool calls it is writing), or what a harness at work is doing. Then the queue and the messages: the user's in bubbles on the right, the harnesses' answers on the left, rendered as Markdown. The composer sits above them, with a round send button. Enter sends; Shift+Enter starts a new line. The paperclip, or dropping files on the composer, attaches images (PNG, JPEG, GIF, WebP) and text files to the message, at most ten; a file that is neither is refused with a sentence. Attachments go with a message to the run, not with one steered to an agent, and show under the message: an image as itself, a file by its name, each opening as it was attached. Typing `/` offers the commands that work in the harnesses the message would reach (the engine's control commands its features answer, the harness's command files, and its skills, from `node.command("commands")`), picked with the arrows and Enter or Tab, or a click. While harnesses work, the send button becomes a stop button, and Escape does the same: it interrupts their work and the turn comes back to the user, the conversations kept and the harnesses ready for the next message. A message written while harnesses work waits in a queue: **Steer** sends it to the working harnesses at once, which read it at their next step, within the same turn, and **Delete** drops it; when the turn comes back, the first one queued goes out. With nothing selected the journal is the run's, every message; with harnesses or agents selected it is theirs, a harness standing for all its agents: what each was told and answered, by whom when another agent sent it, with each tool it used named, in the order it happened, each event once, and what they write now at the top. With one harness or one agent selected, the composer talks to that agent alone: a message reaches it at its next step, and the stop button stops it. With several selected there is no composer, so a message never goes to the wrong agent.
- **Middle, the workflow** as it was launched: the node whose turn it is glows green, and a harness at work pulses. From each harness that has run, an arrow leads to its **agents**, a tree of boxes with the agent icon: the harness's own agent, then under each agent the subagents it launched, with an arrow each way. A box appears when its subagent is launched, pulses while it works, and stays, dimmed, once it is done, so the tree shows what happened. Each tree goes under its harness, else above, right of, or left of it, wherever it covers no node and no other tree ([`public/agent-tree.js`](public/agent-tree.js)). A click selects a node, an agent, or an arrow; Cmd or Ctrl and a click adds a node or an agent to the selection, or takes it out; a click on the empty canvas selects nothing, the run. A **right click** offers what can be done now: on a harness at work, send it a message or stop what it is doing; on a subagent at work, the same for that subagent; on a user whose turn it is, write as that user; on the canvas, pause, resume, or stop the run, interrupt the harnesses, and fold or open the panels. Each also opens the statistics or the trace.
- **Right, the properties** of what is selected, its **statistics** first, with what it **cost** when the harness counts costs (the run's, a harness's with its subagents', an agent's own; the models without a price are named): tokens in all and per second, the median time to the first token and per call, then the output split into thinking, messages, and tool calls, and the prompts into new input, read from cache, and written to cache, each with a bar; then model calls, steps, turns, tool calls and how many failed, the time in the model, writing, and in tools, and the tokens per model and the tools used. Providers count output as a whole, so its split follows the characters of each part unless the provider counts thinking. Then the **context**: what fills the agents' context windows now, split into the system prompt, tools, memory (the swarm's memory notices and what its memory tools returned), added context (what the harness and the runtime add, such as the time and the working folder), messages, thinking, tool calls, and tool results. With one agent selected it is that agent's window: the share used, the tokens used over the window, a bar, each part against the window, the **autocompact buffer** (the share of the window above the point where it compacts, when it compacts on its own) and the free space, when and how it compacts, how many times it did, and its last prompt as the provider counted it; folds list its tools, its memory, and its added context, each with its tokens. With several agents, a harness of several agents, or nothing selected, the parts are added up, each against their total, with no window. The parts are priced as DeepSeek Harness's token meter prices them, four characters a token, and scaled so that at the agent's last call they add up to the prompt the provider counted; they show ≈. With several things selected, the statistics are those of all their agents, each counted once. Nothing that is zero or unknown is listed. Below them, the run: its settings, state, and the files written in its environment since it started. A user: its turn, messages, and arrows. An arrow: what went along it. A harness: its state, its subagents, session, the title of its conversation, **While it runs** (below), **Changes by turn** (below), the files its tools wrote, and its **trace**, laid out like DeepSeek Harness's, the newest first: the harness's agent and each subagent, each turn (the latest open), each step, and in it what the agent was told, what it thought and said, and each tool call with its arguments and result. An agent: its task, who launched it, its model and state, its conversation's title when the harness gives one, **While it runs** for its own session, and its own trace. Several things: what each is. **Open in a window** shows a trace in a window of its own that keeps up with the run. A file opens in a window of its own: text, images, and PDFs show there, and **Open raw** gives the file as is.

**While it runs** offers what a user does to a live harness or agent, each only when the harness turns its feature on for that agent: the **permission mode** (when the harness lets a client change it), **plan mode** on (with what to plan) or off, and its latest plan; the **goal**: Show, Pause, Resume, Clear, and Set; **Compact now**; the **working directory**: Show and Move; and, for a harness that imports transcripts, **Continue from a transcript…**, a Claude Code or Codex session (JSONL) that becomes the harness's conversation. A command opens the harness when it is not open, and its outcome shows under the controls.

**Changes by turn**, for a harness that keeps a file history, lists what each of its turns changed in the environment: each file with its lines added and removed, a click showing its diff in a window. **Revert to before this turn** first shows what it would do (the files put back, deleted, and those left alone because someone changed them since), then does it on confirmation: the files go back, and the conversation goes on from before that turn in a new session, which the run saves, so a restarted server continues there. Each revert can be undone.

When a harness asks to go on (a tool call that needs the user's approval, such as one reaching outside the environment's folder under a harness that asks) or asks the user questions, the journal shows it where it happened. An approval says which agent asks, which tool, on what (the paths, addresses, or command it names), why, and when it is refused if nobody answers; it offers only the answers the harness's preset allows, among **Allow once**, **Always allow** (with how long it lasts: this call, the agent's turn, this folder for every harness, or everywhere, starting from the harness's own), **Allow the rest of the turn**, and **Reject**, with a line of feedback the agent reads when a rejection takes one. Questions show their options, a box for an answer in one's own words, **Send**, and **Dismiss**. The harness waits meanwhile, its node saying so, and once closed the journal says what became of it: allowed (and for how long), rejected (with the feedback), answered, expired with no answer in time, or cancelled. What the engine says about a harness, such as an option of the harness it left out or a tool it does not run, shows in the chat as a note from that harness, once per run. What a tool asks to show appears in the journal where it happened, and stays there when the run is opened again, since it is kept with the run's messages. Files (`present`, what `python` or a media tool made) show as cards: an image inline, audio and video with a player, any other file opening in its window; a file outside the environment is named and not served. A chart (`chart`) is drawn by the Web itself from the tool's Chart.js configuration, as SVG ([`public/chart-svg.js`](public/chart-svg.js)): bar (vertical, horizontal, stacked), line (filled or not), pie, doughnut, polar area, scatter, and bubble charts; another type, and every chart under **Data**, shows its data as a table. Nothing of the configuration runs: only its numbers, its text escaped, and plain CSS colors reach the drawing. The Web draws them itself rather than vendoring Chart.js, so it needs no library and loads nothing from a network. A page (`render_html`) is kept in the run's log folder, `shows/<id>.html`, and drawn only in an `<iframe sandbox="allow-scripts">` from `srcdoc`, never with `allow-same-origin`, so its code runs in an opaque origin with no access to LittleWhale ([`public/show-page.js`](public/show-page.js)). A page whose code does not reach the network gets a content security policy at the head of its document (inline code only, nothing loaded from an address, no form sent, no connection) and the same as the frame's `csp` attribute; one whose code does is drawn only after the user clicks **Show the page**. A research run says when it starts and when its plan is approved, and its report shows whole when it is done; its plan's approval is a question like any other. When the review of a plan chooses **Start new session**, the harness goes on in a new conversation that starts with the plan, the journal says so, and the run saves the new session.

A harness may start a turn nobody in the run asked for: a [scheduled task](#schedules) that came due, a background job that finished and woke its agent, a goal's next round. The journal shows a scheduled task's message under the name of its schedule, and the turn's answer, marked as answering it, or as on its own, follows the harness's arrows as an answer no user asked for does.

A message goes to every node the user's arrows reach. The harnesses among them work on it, and when the last one has answered, the turn comes back to the user who wrote ([`public/run.js`](public/run.js)). A workflow that starts at a harness tells it to begin; a harness's answer that no user asked for follows its arrows: the harnesses it reaches work on it, and the first user it reaches has the next turn. A run where no harness works and no user has the turn has **finished**, and so has one whose answer reaches an end user (a user with no outgoing arrows). The desktop opens a run's window by itself when the turn comes to the user, a harness asks something, or the run finishes. While a harness works, the chat and its node say what it is doing; an answer that says why a harness could not work shows in red.

### Logs

What a run puts out goes in its log group's folder, `~/.littlewhale/logs/<log group>/<run id>/`: `run.json` (the run as it is now, its chat included), `events.jsonl` (one line for each thing that happened to it: launched, a message, an answer, paused, settings changed, and so on), and `<node>.trace.jsonl` for each harness node (its agents' session events, from which the trace, the journal, and the statistics are drawn: each request's tools kept as their names and estimated tokens, each message with its place in the context and its estimated tokens, taken before long texts are cut, and a `littlewhale/agent` line for each session naming the LittleWhale agent behind it, the session that launched it, and how it compacts; traces logged before the engine have one `littlewhale/presets` line instead, and still open). A restart clears the traces. Renaming a log group renames its folder while the folder is still where its name put it, and a run moved to another log group takes its logs along. Logs will hold more later; for now they hold what the run's views need.

### The runtime

Everything runs on the engine ([`../engine`](../engine/README.md)), on DeepSeek Harness. The server starts one engine on LittleWhale's home folder and closes it when it stops; the engine keeps DeepSeek Harness's sessions in `~/.littlewhale/dsh/`, where earlier runs left theirs, so those runs can be continued too.

[`harness-definition.mjs`](harness-definition.mjs) turns a saved harness, its swarms, their agents, and their providers into an engine definition:

- each agent's prompts are joined into one prompt, and its tool paths become the engine's tool ids. A tool the engine does not run is left out, and the run says so;
- each model carries its provider, id, and effort, the reasoning levels it offers there (from [`reasoning-effort.mjs`](reasoning-effort.mjs)), its sampling (Unsloth Studio's recommended values, with the [model settings](#model-settings) over them), and what its provider's listing says of it: name, context window, output limit, and input;
- providers go without their keys, which go to the engine apart, from the saved key or else the provider's environment variable;
- the harness's values become the definition's options, and the own values of the agents its swarms run its agent options. An option the engine no longer declares is left out, and the run says so;
- its models for other jobs become the definition's `services`, their providers joining the definition's; its MCP servers that are on become `mcpServers`, and each agent's `mcpServers` names those it is given. A server's secrets go to the engine under `mcp:<name>`, beside the providers' keys.

The engine checks the definition before a node opens; a harness that cannot start lists every problem in the chat.

[`run-nodes.mjs`](run-nodes.mjs) drives each harness node of a run as one engine node, with an id made from the run and the node. It declares that it answers approvals and questions and shows files, charts, and HTML pages. It opens on the node's first message (or on a command from the properties, or when a scheduled task comes due for it), in the run's environment folder, and continues the session the run saved, so a harness remembers the run's conversation and a restarted server goes on with it; a session that cannot be continued is replaced by a new one, and the run says so. A steered message and a message to one agent reach it at its next step. An interrupt stops the work and keeps the nodes and their conversations. Restart, Stop, and moving a run to another folder close its nodes; the next message opens them again. The client answers approvals and questions: the run holds each one until it is answered, and one left open when the server stops closes as withdrawn. The node's session events go to its trace, with a `littlewhale/agent` line for each session the engine names; its streaming makes the live view; and its notes and notices go to the chat ([`trace-log.mjs`](trace-log.mjs)).

The runtime needs DeepSeek Harness built once, with Node 24 or later (the server runs on the same Node):

```sh
npm run setup
```

The server keeps runs in `runs.json`, log groups in `log-groups.json`, and environments in `environments.json`:

| Request | Effect |
|---|---|
| `GET /api/runs` | The runs, newest first |
| `POST /api/runs` | Launch one from `{workflowId, name, logGroup, environment}`: `logGroup` is `{id}` or `{name}`, `environment` is `{id}` or `{name, folder}` |
| `POST /api/runs/<id>/pause`, `resume`, `restart`, `stop` | Change its state |
| `POST /api/runs/<id>/messages` | The user whose turn it is writes `{text, images?, files?}`: `images` `[{name, mimeType, data}]` (base64, PNG, JPEG, GIF, or WebP, 5 MB each), `files` `[{name, text}]` (1 MB of text each), ten at most. Attachments are kept in the run's log folder, `attachments/<id>`, and the message keeps `attachments: [{id, name, kind, mimeType?, size}]`. While harnesses work, it is queued (at most 20); a queued message with attachments cannot be steered |
| `GET /api/runs/<id>/attachment?id=<a>` | One attachment of a message, as it was attached |
| `GET /api/runs/<id>/page?id=<p>` | A page a harness showed, as text with a `sandbox` content security policy: the client draws it in a sandboxed frame |
| `POST /api/runs/<id>/nodes/<node>/command` | `{name, params}`: a command a feature offers on the harness node (`node.command`): `permission-mode`, `plan-mode`, `goal`, `compact`, `working-directory`, `file-changes`, `file-diff`, `file-revert`, `cost`, or `commands`. A command about a session names the node's own unless `params.session` names another. Opens the node when it is not open; answers `{result}`, or the engine's refusal with its `code` (409 for `BUSY`, `REFUSED`) |
| `POST /api/runs/<id>/nodes/<node>/import` | `{transcript}`: a Claude Code or Codex JSONL becomes the harness node's conversation (`engine.importSession`), which its next message continues |
| `POST /api/runs/<id>/interrupt` | Interrupt the harnesses at work; the turn comes back to the user, and the nodes stay open with their conversations |
| `POST /api/runs/<id>/queue/<q>/steer` | Send a queued message to the working harnesses now: they read it at their next step, in the same turn |
| `DELETE /api/runs/<id>/queue/<q>` | Drop a queued message |
| `GET /api/runs/<id>/interactions` | `{interactions}`: the approvals and questions its harnesses wait on, each with `id`, `node`, `session`, `kind`, and `at`. An approval has the engine's fields (`agent`, `parent`, `tool`, `reason`, `permission`, `patterns`, `always`, `lasts`, `choices`, `feedback`, `expiresAt`) and the asking agent's `agentName`; questions have `questions` |
| `POST /api/runs/<id>/interactions/<x>` | Answer one: `{choice, feedback?, lasts?}` for an approval, `choice` one of its `choices`, `feedback` only with `reject` when it takes feedback, `lasts` (`once`, `turn`, `environment`, `engine`) only with `always`; `{answers: [{id, selected, custom?}]}` or `{cancelled: true}` for questions. The run keeps it with its `outcome` (`allowed`, `rejected`, `answered`, `expired`, `cancelled`) and `answer` |
| `PATCH /api/runs/<id>` | Change its `{name, logGroup, environment}`, given as in a launch, while it runs |
| `GET /api/runs/<id>/trace?node=<node>` | `{events}`: the harness node's session events, its subagents' included, from the run's logs |
| `GET /api/runs/<id>/insight` | `{stats, context, cost, nodes: {<node>: {stats, context, cost, title, agents}}}`: the statistics of the run's model calls and what fills its agents' context windows, added up ([`public/trace-stats.js`](public/trace-stats.js)), the run's, each harness node's, and each agent's, with each node's agents (`id`, `parent`, `name`, `label`, `agentName`, `agentId`, `model`, `active`, `root`, `title`, `cost`). `cost` is the cost-accounting feature's totals (`engine.sessions()`): a node's with its subagents', an agent's own, the run's added up; null without the feature |
| `GET /api/runs/<id>/live` | `{nodes: {<node>: {<session>: {turn, step, reasoning, text, tools}}}}`: what each agent's model is writing now |
| `POST /api/runs/<id>/nodes/<node>/message` | Give one agent of a working harness a message, `{text, sessionId?}`, at its next step; the node's own agent when no session is given, and then it shows in the chat |
| `POST /api/runs/<id>/nodes/<node>/stop` | Stop what one agent of a working harness is doing, `{sessionId?}`; stopping the node's own agent ends the node's work, its answer saying it was stopped |
| `GET /api/runs/<id>/files` | `{folder, files}`: the environment's files, each with `changed` (written since the run started) and `by` (the nodes whose tools wrote it) |
| `GET /api/runs/<id>/file?path=<path>` | One file of the environment, as is; nothing outside it |
| `DELETE /api/runs/<id>` | Forget it |
| `GET /api/log-groups`, `GET /api/environments` | The saved log groups; the saved environments and the folder new ones go in |
| `PATCH /api/log-groups/<id>`, `PATCH /api/environments/<id>` | Rename one: `{name}`, its folder following; an environment also takes `{folder}` |
| `GET /api/folders?path=<path>` | `{path, parent, folders}`: the folders inside one, for choosing an environment's folder; a missing path opens at its nearest parent |

## Schedules

An agent can schedule tasks for its conversation when its harness enables `agentWakeups`. The engine stores tasks and delivers them when due, even after the run window closes or the server restarts. In **My Little Whale**, open **Schedules** from Workspace or from **Activity**. Selecting a scheduled task in Workspace opens its details. Each task shows its title, prompt, next due time, recurrence, status, and recent history. Its run and harness link opens the run canvas. **Cancel** asks for confirmation before removing the task.

When a task comes due, an open harness node that holds its conversation takes it as a turn of its own. A paused run takes none: pausing holds its nodes' deliveries (`node.holdSchedules`), and resuming delivers what came due meanwhile, so its turns run and their answers reach the run. When none does (the engine's `schedule-due`): if its run is in progress, the server opens the node, which takes it; if the run is paused, it is taken on resume, as is a task aimed at a new conversation; if the run has ended or was forgotten, the task waits, and Schedules shows that it is waiting for a run that has ended. A task aimed at a new conversation is delivered into the harness node's own, since a harness node has one conversation. Either way the journal says which schedule sent it, and the answer follows the workflow's arrows as an answer no user asked for ([Runs](#runs)). At start, the server opens the nodes of runs in progress whose tasks came due while it was down.

| Request | Effect |
|---|---|
| `GET /api/schedules` | `{schedules}`: the engine's tasks (`engine.schedules()`), each with `run` (`{id, name, status}`, or null for a forgotten run), `harness` (`{node, label}`), and `waitingForRun`, true when occurrences are due and the run has ended |
| `DELETE /api/schedules/<id>` | Cancel one: `{cancelled}` |

The server takes the engine's clock from its own options (`startWebServer({ clock })` in [`server.mjs`](server.mjs)), so a test can move time.

## Saved layout

The server saves icon positions and ordered favorites in `~/.littlewhale/desktop.json` so they follow the workspace across browsers and restarts. Set `LITTLEWHALE_HOME` to use another folder. Run as a program, [`server.mjs`](server.mjs) uses `LITTLEWHALE_HOME`, `HOST`, and `PORT`. When imported, `startWebServer({ home, host, port, clock })` resolves with `{ url, close }`.

| Request | Effect |
|---|---|
| `GET /api/desktop` | Returns the icon positions in `icons` and the ordered location IDs in `favorites` |
| `PUT /api/desktop/favorites/<location>` | `{}` adds a location once. `{"before":"models"}` places it before Models and `{"before":null}` places it last |
| `DELETE /api/desktop/favorites/<location>` | Removes the shortcut from Favorites |
| `PUT /api/desktop/icons/<id>` | Stores one icon's position from a JSON body `{"x": 0, "y": 0}` |
| `DELETE /api/desktop/icons` | Forgets every icon position, so icons return to their starting places (Arrange Icons) |
| `GET /api/providers` | Returns the providers in order: `{"providers": [{"id", "kind", "name", "baseURL", "hasApiKey"}]}`. API keys never leave the server |
| `POST /api/providers` | Adds a provider from `{"kind", "name", "baseURL", "apiKey", "api"}` |
| `PUT /api/providers/<id>` | Changes a provider; an empty `apiKey` keeps the saved key |
| `DELETE /api/providers/<id>` | Removes a provider |
| `PUT /api/providers/order` | Reorders the providers from `{"ids": [...]}` |
| `GET /api/models` | Returns `{"vendors": [{"vendor", "models": [{"name", "contextWindow", "maxOutput", "input", "price", "created", "description", "providers": [{"id", "name", "modelId", "price", "effort"}]}]}], "online", "providers"}`. `effort` is what reasoning effort the model takes there: `{"supportsReasoning", "style", "alwaysOn", "supportsOff", "levels", "defaultEffort", "providerType"}` |
| `GET /api/models/settings?key=<key>&id=<id>…` | Returns a model's settings: `{"fields", "defaults", "source", "saved"}`. `key` is the model's `key` from `/api/models`; `id` repeats once per id the model goes by |
| `PUT /api/models/settings` | Saves `{"key", "values"}` over Unsloth's values; empty `values` forget them |
| `GET /api/prompts?path=<folder>` | Returns a folder of the prompt library: `{"path", "trail", "entries": [{"type": "folder", "path", "label", "count"} \| {"type": "prompt", "path", "label", "kind"}]}`. Without `path`, the top folder |
| `GET /api/prompts?file=<prompt>` | Returns one prompt: `{"path", "trail", "name", "source", "kind", "used", "text"}` |
| `GET /api/tools?path=<folder>` | Returns a folder of the tool library: `{"path", "trail", "entries": [{"type": "folder", …} \| {"type": "tool", "path", "label", "id", "summary", "experimental", "engine": {"runnable", "ready"}}]}` |
| `GET /api/tools?file=<tool>` | Returns one tool as in [`tools/README.md`](../tools/README.md), with `prompt` and `guidance` replaced by the prompts themselves: `{"path", "name", "kind", "text"}`, and `engine`: `{"runnable", "family", "needs": [{"text", "met": true \| false \| null}], "ready", "error"}` |
| `GET /api/prompts?all`, `GET /api/tools?all` | Returns every item of the library: `{"entries": [{…, "folder": ["Vendor", "Kilo", "Files"]}]}`, each with the labels of its folders |
| `GET /api/agents` | Returns the predefined agents, each with `"builtin": true` and `"folder"`, the labels of the folders it shows in (`["LittleWhale"]`, `["Vendor", "Kilo"]`), then the user's in order: `{"agents": [{"id", "name", "description", "toolDescription", "models": [{"providerId", "modelId", "name", "vendor", "providerName", "effort": "<level>" \| null}], "prompts": [{"path"} \| {"path", "section"} \| {"text"}], "tools": ["<tool path>"]}]}`; predefined swarms, harnesses, and workflows carry `folder` too; an agent whose saved tools changed with the tool library also has `"toolChanges": [{"path", "id", "decision": "merged", "into", "note"} \| {"path", "id", "decision": "left-out", "reason"}]` until it is saved again |
| `POST /api/agents` | Adds an agent from those fields |
| `PUT /api/agents/<id>` | Replaces an agent's fields; a predefined agent answers 403, as it does to `DELETE`, and so do predefined swarms and harnesses |
| `DELETE /api/agents/<id>` | Removes an agent |
| `PUT /api/agents/order` | Reorders the agents from `{"ids": [...]}` |
| `GET /api/swarms` | Returns the predefined swarms, then the user's in order: `{"swarms": [{"id", "name", "agents": [{"agentId", "startOnLaunch", "memory": {"fullContext", "compactedContext", "dialogue", "episodic", "plans"}}], "switchModel", "switchEffort", "subagents": {"enabled", "agentIds", "parallel", "serial", "stopOthers"}, "messaging"}]}`. A memory's access is `"none"`, `"read"`, `"write"`, or `"readwrite"`. Agents that no longer exist are left out |
| `POST /api/swarms` | Adds a swarm from those fields; missing ones take their defaults |
| `PUT /api/swarms/<id>` | Replaces a swarm's fields |
| `DELETE /api/swarms/<id>` | Removes a swarm |
| `PUT /api/swarms/order` | Reorders the swarms from `{"ids": [...]}` |
| `GET /api/harness/options` | Returns what the harness form draws: `{"services": [{"id", "title", "summary", "tools"}], "groups": [{"id", "title", "features": [{"id", "title", "summary", "options": [{"id", "kind", "label", "help", "min", "max", "unlimited", "choices": [{"id", "label", "help"}], "fields", "maxItems", "maxLength", "perAgent", "advanced", "when": {"option", "is"}}]}]}], "presets": [{"id", "label", "summary", "values": {"<feature id>": {"<option id>": value}}}]}`, groups and features in order. 503 when the engine could not start |
| `GET /api/harnesses` | Returns the predefined harnesses, then the user's in order: `{"harnesses": [{"id", "name", "swarmIds", "options": {"<feature id>": {"<option id>": value}}, "agentOptions": {"<agent id>": {"<feature id>": {"<option id>": value}}}, "services": {"<service id>": {"providerId", "modelId", "dimensions"?}}, "mcpServers": [{"name", "title", "transport", "command", "args", "cwd", "url", "enabled", "agentIds", "secrets": {"env": ["<name>"], "headers": ["<name>"]}}]}]}`, with a value for every option. `agentIds` null gives a server to every agent; `secrets` names the secrets set, never their values. A number without limit is `null`. Swarms and agents that no longer exist are left out; a harness stored in the old shape is converted |
| `POST /api/harnesses` | Adds a harness from those fields; an option left out takes LittleWhale's value. A value the engine does not take, an unknown option, or an agent's own value of an option that is the same for every agent answers 400 with `{"error", "problems": [{"path", "message"}]}`; the old shape answers 400 |
| `PUT /api/harnesses/<id>` | Replaces a harness's fields, checked the same way. Each MCP server may carry `env` and `headers`, `{"<name>": "<value>"}`: an empty value keeps the saved one, a name left out is removed, and a server given neither keeps all its secrets. A model for other jobs whose provider is gone, or a server the engine refuses, answers 400 with the problems |
| `DELETE /api/harnesses/<id>` | Removes a harness |
| `PUT /api/harnesses/order` | Reorders the harnesses from `{"ids": [...]}` |
| `GET /api/providers/status` | Returns `{"<id>": {"online", "models", "reason"}}`: `online` is `true` for a connected provider, `false` for one that is not, and `null` for one LittleWhale cannot check yet; `models` is how many models it lists, or `null`; `reason` says why it is not online (`no-key`, `no-url`, `key-rejected`, `http-<status>`, `unreachable`, `unchecked`), or `null` |

Providers are stored in `~/.littlewhale/providers.json`, readable only by the user, because it holds the API keys in plain text. Agents are stored in `~/.littlewhale/agents.json`, swarms in `~/.littlewhale/swarms.json`, harnesses in `~/.littlewhale/harnesses.json`, and workflows in `~/.littlewhale/workflows.json`.

Positions are in pixels from the top-left corner. An icon that would fall outside a smaller viewport is shown at the nearest edge, and its saved position is kept.

## Brand assets

[`public/assets/`](public/assets/) holds the LittleWhale artwork:

| File | Contents |
|---|---|
| `LittleWhale.svg` | The mascot as vector art, source of the wallpaper |
| `little-whale-logo.png` | The mascot, 603×603; the app icon (favicon and Apple touch icon) and the My Little Whale desktop icon |
| `little-whale-logo-text.png` | The mascot with the LittleWhale name, 1637×571 |

## Palette

The desktop keeps the mascot's original background. Workspace panels use opaque charcoal surfaces, lilac controls, and a brighter foreground for text. The shared colors are defined in [the desktop stylesheet](public/desktop.css).

| Color | Hex | Variable | Use |
|---|---|---|---|
| Desktop | `#1E1E22` | `--lw-dark` | Wallpaper background |
| Surface | `#202127` | `--lw-surface` | Window content |
| Panel | `#282930` | `--lw-panel` | Cards and window bars |
| Foreground | `#EEEDF4` | `--lw-light` | Primary text |
| Muted | `#B0AFBD` | `--lw-muted` | Supporting text |
| Purple | `#3B21A0` | `--lw-purple` | Brand and icon artwork |
| Lilac | `#C9B8FF` | `--lw-lilac` | Controls and selected items |
