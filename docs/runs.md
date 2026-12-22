# Runs

A run is one execution of a workflow. It has a name, a log group where it writes its logs, and an environment: the folder its agents work in, the only place they may write.

## Launching a run

Open **My Little Whale** → **Runs**. It lists your workflows, each with a green play button. A dot **pulses green** on a workflow with a run in progress and turns **amber** while that run is paused.

Click a workflow to open its **run window**:

| Field | What it is |
|---|---|
| **Model** | Only for a workflow whose agents include some without a model of their own, under the workflow's title: the model they run on, with the help `The agents of this workflow that have no model of their own run on it:` and their names. Pick one model of an online provider; the one kept last time is already chosen. When no agent that starts on launch has a model, as in a predefined workflow, **Launch** waits until one is chosen; otherwise the field is optional. Launching keeps a model chosen here as the workflow's [Model option](workflows.md#options). While a run is in progress, **Save** keeps a change, which applies from the next conversation of each harness |
| **Name of the run** | By default the workflow's name and the date and time, such as `Review 2026-12-09 12:00` |
| **Log group** | Where the run logs. By default a new group named like the run; or choose a saved one. Changing the name of a saved group renames it |
| **Environment** | The folder the agents work in. By default a new environment named like the run, in `~/.littlewhale/environments/<name>`. Type any folder or choose one with **Browse…**, or pick a saved environment. A missing folder is created |

Beside the run's state, a small yellow dumbbell says when the workflow has no training in use for the chosen model. The run goes on untrained: the mark blocks nothing, and a click offers **Train it for <model>** ([Agent training](agent-training.md#the-marks)). When a trained agent runs, the journal says so.

To let agents work on an existing project, point the environment at the project's folder.

When that folder is in a git repository, the commits the agents make with shell commands are yours: you are the author, by the name and email git has for you in that repository (its own first, then your global ones), and LittleWhale (`agent@littlewhale.invalid`) is the committer. LittleWhale reads the two when a harness of the run opens, and gives the agents nothing else of your git configuration. When git has no name and email for you, a commit is refused and the run says what to set; set them and restart the run. What a commit message says, a `Co-authored-by` line included, is up to the project's instructions. A run a [board](boards.md) launches commits as [the board says](boards.md#what-a-board-writes-and-where) instead.

Buttons:

| Button | Effect |
|---|---|
| **Launch** | Starts the run. Disabled, saying why, while the workflow cannot start without a **Model** and none is chosen |
| **Save** | Applies changed settings to the run in progress. A run moved to another folder restarts its harnesses there, keeping their conversations |
| **Pause** / **Resume** | Holds and releases the run |
| **Restart** | Clears its messages and starts it again from the workflow as it is now |
| **View** | Opens the run's canvas |
| **Stop** | Ends the run |

A workflow has one run in progress at a time; the runs a [Kanban board](boards.md) launches for its teams are not counted, and are not listed here. Its settings stay editable while it runs.

A run in progress has an **icon on [Advanced View](desktop.md#the-desktops)** with its state and how long it has run; a click opens its run window, and a right click offers its controls. A run's window opens there by itself when the turn comes to you, a harness asks something, or the run finishes; when you are on another desktop, you stay on it and Advanced View's dot at the top edge turns yellow.

## The run canvas

**View** opens the run canvas in three columns. Drag a side panel's inner edge to resize it; click its arrow to fold it to a thin bar, and click the bar to open it again. At first only the journal is open. In a narrow window, **Journal**, **Canvas**, and **Properties** switch between the three.

### Left: the journal

The journal is the conversation, newest first, with [the plan](#the-plan) above it when there is one. It keeps the run's newest 1000 messages: in a run that goes on and on, such as a [loop](workflows.md#an-arrow-from-a-harness-to-itself), the oldest give way to new ones.

- **At the top of the messages, what is happening now**: what each model is writing as it writes it (its thinking, its text, and the tool calls it is writing), or what a harness at work is doing.
- **Then the queue and the messages**: yours in bubbles on the right, the harnesses' answers on the left, rendered as Markdown. An answer that says why a harness could not work shows in red.

#### The plan

When an agent has a [Smart Planner](harnesses.md#smart), its plan is above the messages and changes as the work goes on. Always in sight are its goal, the task it is on, and a count, such as *3 of 9 done · 1 blocked · 2 waiting for you*. Click it, or press Enter on it, to open the rest, and again to fold it:

- **The tasks**, in order: done, with what came out of each; the current one; those to do; **Blocked**, with what is missing; **Cancelled**; and **Not finished**, for what an agent left undone.
- Under each task, **the agents launched for it**, each with its own goal, tasks, and agents. One at work is open; one that has finished is a line, which opens with a click. When more than three work on one task at once they stay folded. Those launched when there was no task come last, under **Launched for no task**.
- **Waiting for you**: what the agent left for you. It stays after the answer, until you write again. What a subagent left says for whom: *Left for lead*.

Of a task with many agents only the newest three are listed: **Show 50 of 120 earlier agents** lists more. What you open stays open while the window is. With nothing selected the plan is that of the agent you gave the work to (of each harness, when several have one); with a harness selected, that harness's; with an agent selected, that agent's own. A run whose agents have no planner, or whose work ended before one [started](harnesses.md#smart), shows no plan.

#### What the planner does

A [Smart Planner](harnesses.md#smart) is no agent of the canvas, so the journal says what it does, in its place among the messages and under the name of the agent it plans for:

- **Each time it looks**: why it looked, such as *its time was due* or *the agent wants to deliver*; what it thought, folded to two lines that open with a click; what it decided, a line for each thing: the goal, the tasks it wrote or marked, what was finished before it came, a task it was refused because it was only the answer, the tasks beyond what one subagent takes, which went back to the agent that launched it, the answer it let through or sent back, the work it split, and when it looks again; and what it told the agent, in full, as help, a question, a firm message, its current task, or, after its context was cut, where it is.
- **A look that changed nothing** is one line. Several in a row about one agent are one line with their number, which opens to show each.
- **What the harness does by its own rules**: an answer held because tasks are open, a task that ended and the one that follows, an item an agent left, a subagent warned that its context was compacted, and one stopped because it was compacted too often.

With an agent selected, only what was done about that agent shows, among its messages and tools. The whole run's journal shows the newest 600 of these records. A very long thought is cut at 16,000 characters.

#### The composer

- **Enter** sends; **Shift+Enter** starts a new line.
- The **paperclip**, or dropping files on the composer, attaches images (PNG, JPEG, GIF, WebP) and text files, up to ten. Attachments show under the message and open as they were attached.
- Type **`/`** for the commands that work in the harnesses your message would reach: control commands, the harness's command files, and its skills. Pick one with the arrows and Enter or Tab, or a click.
- While harnesses work, the send button becomes a **stop button**, and **Escape** does the same: it interrupts their work, the turn comes back to you, and the conversations are kept. When the user who would get the turn is an end (no arrow leaves it), the run pauses instead, and **Resume** sets the harnesses to work again.

#### The queue

A message you write while harnesses work waits in a queue (up to 20):

- **Steer** sends it to the working harnesses now; they read it at their next step, within the same turn. A message with attachments cannot be steered.
- **Delete** drops it.
- When the turn comes back to you, the first queued message goes out. In a loop (a harness with an arrow to itself) the turn does not come back while it runs: **Steer** the message, or stop the harnesses, to have it go out.
- A message steered while a harness is starting a new conversation goes out with that conversation's first message.

#### Whose journal

- With **nothing selected**, the journal is the run's: every message, and the [pictures the agents saw](#what-agents-see).
- With **harnesses or agents selected**, it is theirs: what each was told and answered, by whom, with each tool it used, in order, and under a tool that showed the agent a picture, the picture.
- With **one harness or one agent selected**, the composer talks to that agent alone: your message reaches it at its next step, and the stop button stops only it.
- With **several selected**, there is no composer, so a message never goes to the wrong agent.

### Middle: the workflow

The workflow as it was launched:

- the node whose turn it is **glows green**; a harness at work **pulses**;
- from each harness that has run, an arrow leads to its **agents**: a tree of boxes with the harness's own agent and, under each agent, joined by a line, the subagents it launched, in the order they were launched. A box appears when its subagent is launched, pulses while it works (unless your system asks for reduced motion), and stays, dimmed, once it is done.

The workflow's nodes stay where the workflow has them. The agents fill the empty space around them: side by side while they fit, then in rows, laid out again when you resize the window or a side panel. When they do not fit, they go on downward, and you **move the map**:

- **drag the background** with the mouse, or slide a finger over it;
- use the **wheel** or the trackpad;
- with the map focused (**Tab**, or a click on it), use the **arrow keys**, **Page Up**, **Page Down**, **Home**, and **End**.

New agents do not move what you are looking at. The map does not follow the newest agent; what is happening now is at the top of the journal.

Selecting:

- **Click** a node, an agent, or an arrow to select it.
- **Cmd/Ctrl+click** adds a node or agent to the selection, or removes it.
- **Click the empty canvas** to select nothing, which means the whole run.

**Right-click** for what can be done now:

| On | Offers |
|---|---|
| A harness at work | Send it a message; stop what it is doing |
| A subagent at work | The same, for that subagent |
| A user whose turn it is | Write as that user |
| The empty canvas | Pause, resume, or stop the run; interrupt the harnesses; fold or open the panels |

Each also opens the statistics or the trace.

### Right: the properties

The properties of what is selected.

#### Statistics

First, with the **cost** when the harness counts costs (models without a price are named):

- tokens in all and per second; the median time to the first token and per call;
- the output split into **thinking**, **messages**, and **tool calls**, and the prompt split into **new input**, **read from cache**, and **written to cache**, each with a bar;
- model calls, steps, turns, tool calls and how many failed; time in the model, writing, and in tools; tokens per model; tools used.

With several things selected, the statistics add up all their agents, each counted once. Nothing zero or unknown is listed.

#### Context

What fills the agents' context windows now, split into: system prompt, tools, memory, added context (what the harness adds, such as the time and the working folder), messages, thinking, tool calls, and tool results.

With **one agent** selected, it is that agent's window: the share used, tokens used over the window, each part against the window, the **autocompact buffer** (the share above the point where it compacts on its own), free space, how and when it compacts and how many times it did, and its last prompt as the provider counted it. Folds list its tools, memory, and added context with their tokens. With several agents, the parts are added up, without a window. Values marked **≈** are estimates scaled to the provider's count.

#### What else each selection shows

| Selected | Shows |
|---|---|
| **Nothing** (the run) | Its settings, state, and the files written in its environment since it started |
| **A user** | Its turn, messages, and arrows |
| **An arrow** | What went along it |
| **A harness** | Its state, subagents, session, conversation title, **While it runs**, **Changes by turn**, the files its tools wrote, and its **trace** |
| **An agent** | Its task, who launched it, its model and state, its conversation title, **While it runs** for its own session, and its own trace |
| **Several things** | What each is |

The **trace** shows, newest first, each agent and subagent, each turn (the latest open), each step, and in it what the agent was told, what it thought and said, and each tool call with its arguments and result. Of an agent with a [Smart Planner](harnesses.md#smart), it also shows each review of its planner (why it was called, what it read, what it thought, what it decided, and what it cost), each answer that was held, and each task that ended. **Open in a window** shows a trace in its own window that keeps up with the run.

A **file** opens in its own window: text, images, and PDFs show there, and **Open raw** gives the file as it is.

## While it runs

Controls for a live harness or agent, each shown only when the harness turns the feature on:

| Control | What it does |
|---|---|
| **Permission mode** | Changes what the agent may do without asking (when the harness lets you) |
| **Plan mode** | On (with what to plan) or off; shows the latest plan |
| **Goal** | **Show**, **Pause**, **Resume**, **Clear**, and **Set** a goal the agent keeps working toward |
| **Compact now** | Compacts the agent's context |
| **Working directory** | **Show** and **Move** the session's working folder |
| **Continue from a transcript…** | Loads a Claude Code or Codex session (JSONL) as the harness's conversation |

A command opens the harness when it is not open, and its outcome shows under the controls.

## Changes by turn

For a harness that keeps a file history, **Changes by turn** lists what each of its turns changed in the environment: each file with lines added and removed. Click a file to see its diff.

**Revert to before this turn** first shows what it would do: the files put back, deleted, and left alone because someone changed them since. On confirmation, the files go back and the conversation continues from before that turn, in a new session. Each revert can be undone.

## Approvals and questions

When a harness needs your approval for a tool call (for example, one reaching outside the environment under a harness that asks), or an agent asks you questions, the journal shows it where it happened, the harness waits, and its node says so.

An **approval** says which agent asks, which tool, on what (paths, addresses, or the command), why, and when it is refused if nobody answers. It offers only the answers the harness allows:

| Answer | Effect |
|---|---|
| **Allow once** | Runs this call |
| **Always allow** | Runs it and similar calls from now on, for as long as you choose: this call, the agent's turn, this folder for every harness, or everywhere |
| **Allow the rest of the turn** | Runs every call until the turn ends |
| **Reject** | Refuses the call, with a line of feedback the agent reads when the harness takes one |

A harness whose [**Who approves**](harnesses.md#permissions) is the agents themselves never asks you: the journal says what they allowed and refused.

**Questions** show their options, a box for an answer in your own words, **Send**, and **Dismiss**.

Afterwards the journal says what became of each: allowed (and for how long), rejected (with the feedback), answered, expired without an answer in time, or cancelled.

## What agents show you

Tools can show things in the journal, and they stay there when you open the run again:

- **Files** an agent hands over: an HTML page running (see [below](#a-finished-page)), an image inline, audio and video with a player, any other file as a card that opens it in its window. Under each file, **Download** saves it and **Open folder** shows it in your computer's file manager. A file outside the environment is named but not served.
- **Charts**, drawn by LittleWhale itself: bar, line, pie, doughnut, polar area, scatter, and bubble. Under **Data**, every chart shows its numbers as a table.
- **Pages** (HTML) in a sandboxed frame with no access to LittleWhale. A page whose code would reach the network is shown only after you click **Show the page**.
- **Research**: a research run says when it starts and when its plan is approved, and shows its report whole when done. Approving its plan is a question like any other.

### What agents see

When an agent takes a screenshot of a page in its browser, or reads a picture file, the journal shows you the same picture as a thumbnail. **Click it** to open it in a window, as large as fits; **Open raw** there gives it at its own size in a tab.

- In the **whole run's journal**, the pictures an agent saw between two messages, or between two entries of [what the planner does](#what-the-planner-does), are one strip, with the agent's name and how many it saw. The newest is the first, each with the time it was seen, and a strip grows as the agent goes on. It shows 24; the button at its end brings the earlier ones. An agent launched several times in between, one subagent after another, has one strip for them all.
- With **an agent selected**, each picture is under the step that showed it.

They are there for every agent, subagents included, and again when you open the run later. A model that takes no images is shown no picture, so there is none here; a screenshot it kept in a file is in the run's folder.

### A finished page

When an agent hands over an HTML file, such as a game, it runs right there in the journal, read from the file on disk. It goes on while messages arrive, and starts again only when you reload LittleWhale, close the run's window, or select a harness or an agent. Drag the bottom edge of its frame to make it taller. Under it:

- **The file's name** opens the page in a tab of its own.
- **Download** saves the file, and **Copy code** copies what it holds.
- **Open folder** shows the file in your computer's file manager. When LittleWhale runs on a computer without a desktop, or on another computer than your browser, it says so and gives you the folder's path, with **Copy the path**.

In the journal and in its tab, the page is sandboxed: it has no access to LittleWhale, cannot keep anything in the browser (a game's saved high scores, say, are lost), and gets no network. A page whose code would reach the network is shown in the journal only after you click **Show the page**; opening it in its tab lets it reach the network too. The preview loads the one file: a page that needs other files beside it does not find them. Download the file, or open it from its folder, to run it without these limits. A page larger than 2 MB is not shown, only offered for download.

Notes from the engine about a harness, such as an option it ignored or a tool it does not run, show in the journal once per run.

## Turns nobody asked for

A harness may start a turn on its own: a [scheduled task](schedules-and-logs.md#schedules) came due, a background job finished and woke its agent, or a goal went into its next round. The journal shows a scheduled task's message under its schedule's name, and the answer follows the harness's arrows like any answer no user asked for.

## When answers keep failing

When a harness's answer is an error (no credit, a provider down) that would go on to a harness, and it is the third harness answer in a row that is an error, the run **pauses** instead of trying again at once, and the journal says: *Paused: three answers in a row were errors. Resume the run to try again.* Notices, notes, and what agents show do not break the row; an answer that is not an error does. **Resume** sends the waiting harnesses their input again, and the count starts over. Errors that go back to a user never pause the run: the turn is yours.

Stopping the own agent of a harness that has an arrow to itself (the stop button with that harness selected) pauses the run too, so the stop is not undone by the next cycle at once. The journal says so, for a harness named Worker: *Paused: Worker was stopped. Resume the run to start its next cycle.* **Resume** starts it, with the stopped answer as its message.

## Continuity

Each harness keeps its conversation in a session saved with the run, so a harness remembers the conversation, and a run continues after the server restarts. Restart, Stop, and moving a run to another folder close its harnesses; the next message opens them again. Approvals left open when the server stops close as withdrawn.

A message that comes along an arrow that [starts a new conversation](workflows.md#arrows-that-start-a-new-conversation) closes the harness and opens it on a new session, which the run saves in place of the old one. From then on the canvas shows the agents of the new conversation only, and the harness's statistics and trace count it alone: the trace of the earlier conversation is [set aside in the run's logs](schedules-and-logs.md#logs), where it stays with the run's other logs until a restart clears the traces.
