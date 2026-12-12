# Workflows

A workflow is a canvas of nodes joined by arrows. Each node is a [harness](harnesses.md), with its own swarms, models, and options, or a **User**, a person. One node is the **start**. An arrow says where a node's answer goes.

Open **My Little Whale** → **Workflows**. The view works like every [collection view](desktop.md#collection-views): **Add Workflow**, the **LittleWhale** folder of predefined workflows (with a folder for the Workflow Wizard's and one for Little Coder's) and the **Vendor** folder of other projects', **Duplicate** and **Delete** on right click, drag to reorder, **Sort Alphabetically** on the empty view. A **green dot** marks a workflow with at least one harness and a start: one that can be launched.

## The canvas

| Part | What it does |
|---|---|
| **Bar** | The workflow's **name**, **Delete**, and **Confirm**. Confirm or the close button saves |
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

### End users

A User node with **no outgoing arrows** is an **end**. A harness answer that reaches it **finishes the run**, and the run window opens with the result.

## How a run follows the workflow

- A message from a user goes to **every** node that user's arrows reach. The harnesses among them work on it; when the last one has answered, the turn comes back to the user who wrote.
- An answer no user asked for (from a workflow that starts at a harness, or a harness passing work on) follows that harness's arrows: harnesses it reaches work on it, and the first user it reaches has the next turn.
- A plan the user approves for a new session follows the planner's plan arrows (drawn dashed), never its answer arrows.
- The run **finishes** when an answer reaches an end user, or when no harness works and no user has the turn.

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

**Human in the loop**

```
Drafter  -->  Editor (User)  -->  Finisher  -->  User (end)
```

A User node in the middle hands the turn to a person, who reads the draft and writes what the next harness should do.

## Predefined workflows

Predefined workflows open read-only, and the server refuses to change or delete them. **Duplicate** one to make your own. The **Workflow Wizard** workflow is the user and the Workflow Wizard harness, with an arrow each way; the [Workflow Wizard](workflow-wizard.md) launches it. **Little Coder** is a chat with the Little Coder harness, and **Little Coder Plan then Code** has Little Planner hand an approved plan to Little Coder along a plan arrow ([Little Coder](agents.md#little-coder)).

**Vendor** holds a chat with each harness of another project (the user and the harness, an arrow each way), and **Kilo Plan then Code**: the user talks to Kilo Plan, and the plan the user approves for a new session goes to Kilo Code along a plan arrow, as Kilo Code hands a plan from its Plan agent to Code.

When a harness is deleted, workflows that used it lose that node and its arrows.

Launch a workflow from [Runs](runs.md).
