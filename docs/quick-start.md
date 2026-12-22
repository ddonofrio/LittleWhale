# Quick start

This page takes you from a fresh clone to a finished run. Each step links to the page that explains it in full.

## 1. Install and start

You need Node.js `^24.22.3` or `>=26.13.1`, pnpm, and Git. LittleWhale runs on DeepSeek Harness, which must be built once:

```sh
git clone https://github.com/ddonofrio/LittleWhale.git
cd LittleWhale
npm run setup
npm run start:web
```

Open `http://127.0.0.1:5173` in a browser. You see **User View**, a desktop over an animated ASCII whale with one icon, **Mini Coder**, a coding assistant: click it to have it build something at once, with no other step on this page ([Mini Coder](mini-coder.md)). The icons with which you build your own are on **Advanced View**, the desktop to its left: point at the dots at the top of the page and click **Advanced View** ([The desktops](desktop.md#the-desktops)). To serve on another address or port, set `HOST` or `PORT` before `npm run start:web`.

Leave the terminal open: closing it stops the server and every run.

## 2. Connect a model provider

Agents need a model, and a model comes from an inference provider.

1. On Advanced View, click **My Little Whale** (one click opens an icon).
2. In the sidebar, open **Providers** (it is in Favorites).
3. Click **Add Provider**, search for your provider, and open it.
4. Fill in the API key (the name and base URL are filled in for known providers) and click **Save provider**.

The provider's icon gets a green dot when LittleWhale reaches it with your key, and a badge with the number of models it lists.

To use a model on your own machine, choose **Custom Provider** instead, pick the protocol (**OpenAI-compatible** for LM Studio and Ollama), and give its base URL, such as `http://localhost:1234/v1` for LM Studio or `http://localhost:11434/v1` for Ollama. A local server needs no key.

Open **Models** in the sidebar to check that the provider's models are listed. More in [Inference providers and models](providers-and-models.md).

## 3a. The fast way: let the Workflow Wizard build it

1. Click the **Workflow Wizard** icon on Advanced View (or **Create a workflow** in My Little Whale's Workspace).
2. Choose a model. The wizard needs one with a context window of at least 100,000 tokens that can call tools; it checks this for you.
3. Write the **main goal** in one line and, in **description**, anything that helps: inputs, outputs, constraints, which models to use.
4. Click **Start the Wizard**.

The wizard's run opens. Answer its questions in the journal on the left; it builds the prompts, tools, agents, swarms, harnesses, and the workflow, and opens the finished workflow on its canvas. Go to step 5. More in [Workflow Wizard](workflow-wizard.md).

## 3b. The quickest way: run a predefined workflow

Predefined workflows run as they are: their agents come without a model, and you choose it when you launch. Open **Runs**, click **Mini Coder** (a coding agent for small models), and go to step 4.

## 3c. The hands-on way: build it yourself

Build from the bottom up; each item uses the one before it. All of these are in the My Little Whale sidebar.

1. **Agents** → **Add Agent**. Give it a name, pick a model, pick a prompt from the library or click **Add Text of Your Own** and write its instructions, and pick tools (for example `read`, `write`, `edit`, `glob`, `grep`). Click **Confirm**. See [Agents](agents.md).
2. **Swarms** → **Add Swarm**. Give it a name and add your agent. Click **Confirm**. See [Swarms](swarms.md).
3. **Harnesses** → **Add Harness**. Give it a name and add your swarm. The options start at the **LittleWhale** preset, which suits small models; choose another preset from **Presets** if you prefer. Click **Confirm**. See [Harnesses](harnesses.md).
4. **Workflows** → **Add Workflow**. In the palette, click **User**, then your harness. Drag from the handle on the right edge of the User node to the harness, and from the harness back to the User. The User node, placed first, is the start. Click **Confirm**. See [Workflows](workflows.md).

## 4. Launch a run

1. Open **Runs** in the sidebar and click your workflow.
2. When the workflow's agents include some without a model, as a predefined workflow's do, choose the model they run on in **Model**, under the workflow's title; it stays chosen for the next runs. See [Runs](runs.md#launching-a-run).
3. The run window proposes a name, a new log group, and a new environment folder in `~/.littlewhale/environments/<name>`. The environment is the only folder the agents may write in. Change it with **Browse…** to let them work on an existing project.
4. Click **Launch**, then **View**.

## 5. Talk to it and follow it

The run canvas has three columns:

- **Journal** (left): write in the composer and press Enter. Answers appear as they are written. Approvals and questions from agents appear here too, with a button for each answer.
- **Workflow** (middle): the node whose turn it is glows green; a harness at work pulses; each harness grows a tree of its agents and subagents.
- **Properties** (right): click a node or agent to see its statistics, cost, what fills its context window, its trace, and the files it changed.

Press Escape or the stop button to interrupt the agents; the turn comes back to you and the conversation is kept. More in [Runs](runs.md).

## Next steps

- Read [Concepts](concepts.md) to understand how agents, swarms, harnesses, and workflows relate.
- Open a predefined item (the **LittleWhale** and **Vendor** folders in Agents, Swarms, Harnesses, or Workflows) and **Duplicate** it to start from a working example; launch a predefined workflow as it is to try it first. **Vendor** holds the coding agents of DeepSeek Harness, Kilo, and Unsloth Studio as LittleWhale models them.
- Browse the [Tools](libraries.md#tools) library to see what agents can do.
