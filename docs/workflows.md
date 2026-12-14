# Workflows

A workflow is a canvas of nodes joined by arrows. Each node is a [harness](harnesses.md), with its own swarms, models, and options, or a **User**, a person. One node is the **start**. An arrow says where a node's answer goes.

Open **My Little Whale** → **Workflows**. The view works like every [collection view](desktop.md#collection-views): **Add Workflow**, the **LittleWhale** folder of predefined workflows (with a folder each for the Workflow Wizard's, Little Coder's, the Kanban boards' teams, and Self-Improvement's Product team) and the **Vendor** folder of other projects', **Duplicate** and **Delete** on right click, drag to reorder, **Sort Alphabetically** on the empty view. A **green dot** marks a workflow with at least one harness and a start: one that can be launched. A **dumbbell** marks a workflow with trained agents, and names the models they are trained for ([Agent training](agent-training.md)). A workflow that cannot start without a [Model option](#options) (no agent that starts on launch has a model of its own) and has none yet says so when you point at it: `Needs a model: choose it when you launch`.

## The canvas

| Part | What it does |
|---|---|
| **Bar** | The workflow's **name**, **Options** (its [options](#options)), **Delete**, and **Confirm**. Confirm or the close button saves |
| **Palette** | The **ready harnesses** (those with a green dot in Harnesses) and the **User**. Click one to place it in the first free spot, or drag it onto the canvas |
| **Canvas** | The nodes and arrows |

### Nodes

- A harness or the User may be placed any number of times. A name already taken gets " (1)", " (2)", and so on, so every node has its own name.
- **Move** a node by dragging it.
- **Rename** a node with a double click, or **Rename** in its right-click menu. A renamed harness node still says which harness it is.
- **Remove** a node: click it and press Delete or Backspace. Its arrows go with it.

### The start

One node is the start, marked with a green **Start** tab. The first node you place is the start. **Set as Start** in another node's right-click menu moves it there. Removing the start passes it to the first node left, so a workflow with nodes always has one.

- A workflow that starts at a **User** is a conversation: the run waits for that user to write.
- A workflow that starts at a **harness** runs on its own: when launched, the harness is told to begin.

### Arrows

Drag from the handle on a node's right edge to another node to draw an arrow: the first node's output goes to the second. Arrows go one way; two nodes may have one arrow each way. Click an arrow and press Delete or Backspace to remove it.

An arrow from a harness carries its answers. Right-click it and choose **Carry the Approved Plan** to make it carry instead the plan that harness hands over: when one of its agents presents a plan (plan mode) and the user answers **Start new session**, the plan goes along that arrow to the next harness, and the planner keeps its conversation. Such an arrow is drawn dashed; **Carry Answers** turns it back. A harness without one goes on in a new conversation of its own that starts with the plan. Two nodes may have one arrow of each kind.

#### An arrow from a harness to itself

Drag from a harness's handle out of the harness and back onto it to draw an arrow from the harness to itself, drawn as a loop over its top-right corner. The harness then works on its own answers: each time it answers, it is sent that answer and starts again. A run with such an arrow never finishes by itself; **Stop** ends it. Only a harness may have one, and only for its answers.

#### Arrows that start a new conversation

An arrow that carries answers to a harness either continues that harness's conversation (the default) or starts a new one each time. Right-click it and choose **Start a New Conversation Each Time**: whatever the arrow carries becomes the first message of a new conversation, on a new session, and the harness's earlier turns are left behind. Such an arrow is drawn **dotted**; **Continue the Conversation** turns it back. An arrow from a harness to itself starts a new conversation each time from the moment you draw it, since a loop that kept one conversation would fill it.

A new conversation also starts the harness's count of subagents again. A plan arrow needs no such setting: a plan handed over always starts a new conversation.

### End users

A User node with **no outgoing arrows** is an **end**. A harness answer that reaches it **finishes the run**, and the run window opens with the result.

## How a run follows the workflow

- A message from a user goes to **every** node that user's arrows reach. The harnesses among them work on it; when the last one has answered, the turn comes back to the user who wrote.
- An answer no user asked for (from a workflow that starts at a harness, or a harness passing work on) follows that harness's arrows: harnesses it reaches work on it, and the first user it reaches has the next turn.
- A plan the user approves for a new session follows the planner's plan arrows (drawn dashed), never its answer arrows.
- A harness with an arrow to itself is sent its own answer and works on it again, even when the answer also goes to a user. Along a dotted arrow, the harness it reaches starts a new conversation with the message.
- The run **finishes** when an answer reaches an end user, unless the answering harness has an arrow to itself, or when no harness works and no user has the turn.
- A harness that is already working when another answer reaches it does not take that answer up afterwards: it works on the next message that reaches it once it is done. In a loop that also feeds a second harness, that harness works on the loop's newest answer each time it is free, and skips those that came while it worked.
- When you stop the own agent of a harness that has an arrow to itself, the run [pauses](runs.md#when-answers-keep-failing) instead of starting the next cycle; **Resume** starts it.

## Common shapes

**Chat with one harness**

```
User  <-->  Assistant
```

The User is the start, with an arrow to the harness and one back. Every message gets an answer, and the conversation goes on.

**Pipeline that runs on its own**

```
Researcher  -->  Writer  -->  Reviewer  -->  User (end)
```

The first harness is the start. When launched, each harness hands its answer to the next, and the run finishes when the Reviewer's answer reaches the end user. Each harness may use a different model: a small local one for the bulk of the work, a large one where judgment is needed.

**Fan-out**

```
User  -->  Harness A  -->  User
User  -->  Harness B  -->  User
```

Draw two arrows from the same User node, one to each harness, and one back from each. A message reaches every node its user's arrows point to, so the harnesses work on it in parallel, and the turn comes back once both have answered.

**Loop that runs forever**

```
Improver  --.
   ^        |  (dotted: a new conversation each time)
   '--------'
```

One harness, the start, with an arrow to itself that starts a new conversation each time. When launched, it does one cycle of work and answers; its answer is the first message of the next cycle, in a new conversation, so the conversation never grows past one cycle and every cycle has its full count of subagents. The run goes on until you **Stop** it. If three answers in a row are errors (no credit, a provider down), the run [pauses](runs.md#when-answers-keep-failing) instead of trying again at once.

**Human in the loop**

```
Drafter  -->  Editor (User)  -->  Finisher  -->  User (end)
```

A User node in the middle hands the turn to a person, who reads the draft and writes what the next harness should do.

## Options

A workflow's **options** are yours, not the workflow's: they are kept apart from it, so a predefined workflow has them too, and changing them does not change the workflow. **Options** in the canvas's bar opens them (in a predefined workflow, **Options** sits beside **Duplicate**). A workflow not saved yet has none until it is saved.

| Option | What it is |
|---|---|
| **Model** | The model the workflow's agents run on when they have none of their own, one model of an online provider. The help under it names those agents. Agents with models of their own keep them. Agents that only run as subagents of a harness that sets its own **Model for agents without one** (the **Subagents** option of the [Agents](harnesses.md#agents) group) run on that model instead: it is the harness's choice for them. When an agent that starts on launch has a model of its own, the workflow can run without this option, and **Launch** does not wait for it. A change is kept as soon as you choose, and applies from the next conversation of each harness: a run in progress goes on. When every agent of the workflow has a model, the options say `Every agent of this workflow has a model of its own.` |

Beside **Model**, a small yellow dumbbell says when no training of the workflow is in use for that model; it blocks nothing, and a click offers the training. Under it, **Trainings** lists the workflow's trainings, one line each, a click opening its sheet, and **Train an agent of this workflow** opens a new one ([Agent training](agent-training.md#a-workflows-trainings)).

You can also choose the model in the [run window](runs.md#launching-a-run) when you launch, which is where LittleWhale asks for it the first time. **Duplicate** gives the copy a copy of the options; deleting a workflow deletes its options, once a run of it still in progress has ended, and your trainings of it: when it has some, the delete asks first and says how many go with it.

## Predefined workflows

Predefined workflows open read-only, and the server refuses to change or delete them. Their agents come without a model, which is yours to choose: launch one and choose the model in its run window, and it runs as it is; the model stays chosen, and [Options](#options) changes it. **Duplicate** one only to change it. The **Workflow Wizard** workflow is the user and the Workflow Wizard harness, with an arrow each way; the [Workflow Wizard](workflow-wizard.md) launches it. **Little Coder** is a chat with the Little Coder harness, and **Little Coder Plan then Code** has Little Planner hand an approved plan to Little Coder along a plan arrow ([Little Coder](agents.md#little-coder)). The **Kanban** folder holds the teams of the predefined [Kanban boards](boards.md), and **Self-Improvement** the Product team of the [Self-Improvement](self-improvement.md) board: each is a user, the team's harness, and an end, so that a board gives it one message and its run finishes. A board launches them itself; launching one from Runs gives it no ticket and no board tools.

**Vendor** holds a chat with each harness of another project (the user and the harness, an arrow each way), and **Kilo Plan then Code**: the user talks to Kilo Plan, and the plan the user approves for a new session goes to Kilo Code along a plan arrow, as Kilo Code hands a plan from its Plan agent to Code.

When a harness is deleted, workflows that used it lose that node and its arrows.

Launch a workflow from [Runs](runs.md).
