# Workflow Wizard

The Workflow Wizard is an agent that builds a complete workflow from a goal you describe: it writes the prompts and tools that are missing, defines the agents and their models, groups them into swarms, sets each harness's options, and draws the workflow. It is not a special mode: it is a run of a predefined workflow on the same engine as any other, so everything it thinks and does is in its trace.

## Opening it

Click the **Workflow Wizard** icon on [Advanced View](desktop.md#the-desktops), or **Create a workflow** in My Little Whale's [Workspace](desktop.md#workspace). While a wizard run is in progress, the icon opens that run instead of a new wizard; only one wizard runs at a time.

## Step 1: Model

The wizard needs a capable model. The models of your online providers are listed; with none, a notice asks you to set up a provider and offers a button to [Inference Providers](providers-and-models.md).

When you choose a model, the wizard checks at once that it has:

- a **context window of at least 100,000 tokens**, and
- **tool calling**.

Both come from the provider's listing. When the listing does not say whether the model calls tools, LittleWhale sends it the smallest request that offers a tool and sees whether it is accepted. A model that fails the check, or whose answer cannot be confirmed, is refused with the provider's reply; **Check Again** asks again.

The model you choose becomes the Workflow Wizard agent's model: it is kept as the Workflow Wizard workflow's [Model option](workflows.md#options), so it is proposed next time, and the workflow's **Options** in Workflows change it too.

## Step 2: Workflow

| Field | What to write |
|---|---|
| **Main goal** | One line: what the workflow should do. For example, "Review a pull request and write a summary of risks" |
| **Description** | Anything that helps: inputs and outputs, the steps you expect, which models to use where (for example, a local model for the bulk of the work), constraints, examples |
| **LittleWhale's source folder** | Filled in with the folder the server runs from. It must hold `AGENTS.md` and `web/server.mjs`; the wizard writes new prompts and tools there |

Click **Start the Wizard**.

## While it works

The window closes and the wizard's run canvas opens, like any [run](runs.md): the journal on the left, the workflow (you and the Workflow Wizard harness) in the middle, and the agent's trace in the properties.

1. The wizard first reads a guide on how workflows are built, and looks at what already exists.
2. It sends a short summary of its design as a **note**, shown in the journal as an update, and goes on without waiting.
3. It creates or reuses, in order: prompts, tools, agents, swarms, harnesses, and finally the workflow.
4. When it needs something from you, it asks in the journal. Its question ends its turn, and the canvas comes to the front by itself. Answer in the composer.

You can steer it at any time: write while it works and use **Steer** to have it read your message at its next step, or press Escape to interrupt it.

## When it finishes

When the workflow is saved, the wizard says so and the run finishes. Its canvas opens with the summary, and the new workflow opens on its own canvas, in front of My Little Whale's Workflows view. From there, review it, change anything you like, and launch it from [Runs](runs.md).

## What it may touch

The wizard's run works in the **LittleWhale source** environment, whose folder is LittleWhale's source folder, and logs to the **Workflow Wizard** log group. Its harness uses DeepSeek Harness's values: its tools may read outside that folder but not write there. It writes prompts and tools as files in the source folder, and creates agents, swarms, harnesses, and the workflow through LittleWhale's own API.

## Tips

- Be specific about the result you want and how you will judge it.
- Say which models to use, or which providers are available, if it matters; otherwise the wizard chooses among your online models.
- Small local models are welcome as workers in the built workflow; the wizard itself needs the 100,000-token window and tool calling.
- Everything the wizard creates is an ordinary item you can open, edit, or delete.
