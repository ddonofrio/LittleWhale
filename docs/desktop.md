# Desktop and My Little Whale

LittleWhale opens in the browser as a row of desktops over an animated ASCII whale on a dark background, one shown at a time. **Advanced View** has icons you open with one click and windows you move and resize.

## The desktops

| Desktop | Where | What it holds |
|---|---|---|
| **Advanced View** | On the left | The icons, My Little Whale, and every window in which you build, run, and tune something |
| **User View** | In the centre; LittleWhale opens on it | The icons of what is ready to use: [**Mini Coder**](mini-coder.md), a coding assistant you talk to. The [switcher](#going-from-one-to-another) at the top takes you to the other desktop |

Both work on the same agents, workflows, and runs. Going from one to the other stops nothing: runs go on, and each desktop keeps its windows open, where and as you left them.

### Going from one to another

The dots in the middle of the top edge are the **desktop switcher**, one dot for each desktop, with the one shown in lilac.

- **With the mouse**, point at the dots: the desktops' names open below them. Click one.
- **By touch**, tap the dots, then a name.
- **With the keyboard**, press Ctrl+Alt+Left or Ctrl+Alt+Right to go to the desktop on that side. Or press Tab until the dots have the focus, Enter to open the names, Left and Right to choose one, and Enter to go; Escape closes them.

The desktops slide toward the side you go to. When your system asks for reduced motion, the other one appears at once.

A run opens its window by itself when it needs you or finishes ([Runs](runs.md)). It does so on Advanced View; when you are on another desktop you stay there, and Advanced View's dot turns yellow until you go to it. A run open as a [Mini Coder](mini-coder.md) chat opens no window: you already have it there.

### Icons

The icons are on Advanced View.

| Icon | Opens |
|---|---|
| **My Little Whale** | The main window, where you manage providers, models, libraries, agents, swarms, harnesses, workflows, runs, and schedules |
| **Workflow Wizard** | The wizard that builds a workflow from a goal ([Workflow Wizard](workflow-wizard.md)). While a wizard run is in progress, it opens that run instead |
| **Self-Improvement** | The Self-Improvement board's window, the board on which LittleWhale's own teams improve its code ([Self-Improvement](self-improvement.md)). While one of its teams is at work, the icon says **At work** |
| **Agent training** | My Little Whale on Agent training, where you train an agent of a workflow for a model ([Agent training](agent-training.md)) |
| One icon per **run in progress** | That run's window. The icon shows the run's state and how long it has run. Runs' icons appear under My Little Whale. The runs a [Kanban board](boards.md) launches for its teams have none: they open from their ticket |

- **Open** an icon with a click, a tap, Enter, or Space.
- **Move** an icon by dragging it. Its position is saved on the server, so it follows you to another browser.
- **Right-click** an icon for its menu:
  - every icon: **Open**;
  - a run's icon: also the run's controls that apply now, **View**, **Pause** or **Resume**, **Restart**, and **Stop**;
  - My Little Whale: also **Reset to Factory Defaults** (see below).
- **Right-click the empty desktop** and choose **Arrange Icons** to put every icon back on the grid, runs in the order they started.

A new icon takes the first free place on the grid, filling each column top to bottom, then the next column to the right.

### Reset to Factory Defaults

Right-click **My Little Whale** and choose **Reset to Factory Defaults**. After you confirm, the server stops every run and deletes everything in LittleWhale's home folder (`~/.littlewhale`) except your providers. Tick **Delete providers also** (unticked by default) to delete them too. This cannot be undone. See [Data and settings on disk](data.md).

### Windows

- A window opens on the desktop you are on and stays there. Asking on one desktop for a window that is open on another takes you to it.
- Drag a window by its title bar; resize it at its right and bottom edges.
- Close it with its close button or Escape. Keyboard focus returns to the control that opened it.
- On a phone, windows fill the screen.

## My Little Whale

My Little Whale is a window with a sidebar of locations on the left, like a file browser, and the selected location's view on the right. In a narrow window, the **Location** button at the top opens the sidebar.

### The sidebar

| Section | Locations | Starts |
|---|---|---|
| **Workspace** | The overview (below) | Always at the top |
| **Favorites** | Your shortcuts. By default: Providers, Models, Prompts, Tools, Agents, Swarms, Harnesses, Workflows, Runs, Kanban, Logs | Expanded |
| **Build** | Workflows, Kanban, Agent training, Agents, Swarms, Harnesses | Collapsed |
| **Library** | Prompts, Tools | Collapsed |
| **Connections** | Providers, Models | Collapsed |
| **Activity** | Runs, Schedules, Logs | Collapsed |

Managing Favorites:

- **Add** a location: open its section and click its star, or drag it into Favorites.
- **Remove** one: click its star again.
- **Reorder**: drag a favorite by its name or grip, or use **Move Up** and **Move Down** in its menu.
- Right-click a location, or open a favorite's grip menu, for the same actions.

Favorites are saved on the server with the desktop layout.

### Workspace

The Workspace overview gathers what you use most:

- **Workflow Wizard**: **Create a workflow** opens the wizard.
- **Self-Improvement**: **Open the board** opens the Self-Improvement board's window.
- **Workflows**: your latest workflows; a click opens one on its canvas. **View all** goes to Workflows.
- **Recent runs**: the latest runs with their state; a click opens a run's canvas. **Open Runs** goes to Runs.
- **Schedules**: the tasks your agents scheduled and when each is due; a click opens its details. **Open Schedules** goes to Schedules.

### Locations

| Location | What you do there | Page |
|---|---|---|
| **Providers** (Inference Providers) | Connect the services that supply models | [Inference providers and models](providers-and-models.md) |
| **Models** | See the models your providers serve; set their sampling | [Inference providers and models](providers-and-models.md#models) |
| **Prompts** | Browse the prompt library | [Libraries](libraries.md#prompts) |
| **Tools** | Browse the tool library | [Libraries](libraries.md#tools) |
| **Agents** | Give each agent its models, prompts, and tools | [Agents](agents.md) |
| **Swarms** | Group agents and define how they work together | [Swarms](swarms.md) |
| **Harnesses** | Configure how swarms run | [Harnesses](harnesses.md) |
| **Workflows** | Connect harnesses and users on a canvas | [Workflows](workflows.md) |
| **Kanban** | Open a board, start it, create stories, and approve what its teams built | [Kanban boards](boards.md) |
| **Agent training** | Train an agent of a workflow for a model, and read each training's sheet | [Agent training](agent-training.md) |
| **Runs** | Launch a workflow or follow a run in progress | [Runs](runs.md) |
| **Schedules** | Review tasks your agents scheduled | [Schedules and logs](schedules-and-logs.md#schedules) |
| **Logs** | Points you to Runs, where each run's journal and trace are read | [Schedules and logs](schedules-and-logs.md#logs) |

## Collection views

Providers, Agents, Swarms, Harnesses, and Workflows share the same layout and gestures (Kanban has the same **Add** tile and folders, and its own right-click menu: [Kanban boards](boards.md#the-kanban-view)):

- An **Add** tile comes first (**Add Provider**, **Add Agent**, and so on).
- Predefined items, for agents, swarms, harnesses, and workflows, are in folders right after it: **LittleWhale** for LittleWhale's own, **Vendor** for other projects', with one folder per project inside. Open a folder to see what it holds; the path bar above the icons goes back.
- Your own items follow, in the order you left them. **Drag** an item to move it among the others.
- **Open** an item with a click, tap, Enter, or Space.
- **Right-click** an item for **Duplicate** and **Delete** (providers: **Delete**).
- **Right-click the empty view** for **Sort Alphabetically** (providers also offer **Sort by Online**).
- A **green dot** marks an item that is ready to use; a dimmed item lacks something, and hovering it says what.

Forms save with **Confirm** or the close button. A new item closed without changes is not created. A predefined item opens read-only, with **Duplicate** to make an editable copy.
