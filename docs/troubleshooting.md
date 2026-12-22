# Troubleshooting

## The server does not start

- Check the Node.js version: `node --version` must be `^24.22.3` or `>=26.13.1`.
- The port may be taken. Start on another one: `PORT=5174 npm run start:web`.

## Tools show an unknown status, or the harness form shows no options

The engine could not start, usually because DeepSeek Harness has not been built. Build it once, then restart the server:

```sh
npm run setup
```

The Tools view keeps showing the reason until the server restarts.

## A provider stays offline

Hover its icon to see why:

| Reason | What to do |
|---|---|
| No key | Open the provider and enter its API key, or set its environment variable (such as `OPENAI_API_KEY`) before starting the server |
| No URL | Enter the base URL |
| Key rejected | The provider refused the key: check it, and that the account is active |
| HTTP error | The provider answered with an error; check the base URL and the provider's status |
| Unreachable | The address cannot be reached: check the URL, your network, or that the local server (LM Studio, Ollama) is running |
| Cannot be checked | Amazon Bedrock, Google Vertex AI, GitHub Copilot, OpenAI Codex, OpenCode, and Typesafe always show offline for now |

For a local server, the base URL usually ends in `/v1` (`http://localhost:1234/v1` for LM Studio, `http://localhost:11434/v1` for Ollama). The view checks again every minute.

## A model is missing from a selector

Only models of **online** providers are offered. Check the provider in Providers, then the Models view.

## The Workflow Wizard refuses a model

The wizard needs a context window of at least 100,000 tokens and tool calling. Choose a model that has both, or load a local model with a larger context length. When the provider's answer could not be confirmed, click **Check Again**.

## A Kanban board does nothing

Read its status line, at the top of the board's window ([Kanban boards](boards.md#the-status-line)):

- **`Not started`**: click **Start**. A board never calls a team before you do.
- **`Paused`**: click **Resume**. A board pauses by itself when it cannot go on; the sentence it showed says why.
- **`The board has no directory to work in`**: choose one in its **Settings**. The Self-Improvement board works in LittleWhale's own source folder, which must be a clone of its repository, not a downloaded archive.
- **The directory holds files and is not a git repository**: the board does not make a repository over your files. Choose an empty folder, or run `git init` there yourself and commit what it holds. A folder inside another repository, or whose HEAD is detached, is refused too: check out a branch.
- **`Waiting: the team's last answer was an error`**: the team's provider or model failed. Check the provider in Providers and the teams' models in **Workflows** → each team's **Options**; the board tries again by itself.
- **`Nothing can run now.`**: the lines under it say what each open ticket waits for: you (look for **Waits for you** in Resolved, User review, and Feedback), the tickets it depends on, or the tickets under it. With `the place of each call could not be made`, each line gives the reason a ticket is blocked ([Failures](boards.md#failures)).
- **`Setting up the work folder of T-4…`** for a long time: the board's setup command runs there, and may take up to fifteen minutes before it is stopped.
- **The board's window asks for models**: a team's workflow has none. Choose one **Model for every team**, tick **Override the model** under a team you want on another, and click **Open the board**; nothing is kept before you click it. To change them later, use **Models** in the board's **Settings**.

## A board's setup command fails

A line under a board's status line says `T-4 waits: the board could not set up the work folder …: The setup command "npm run setup" ended with exit code 1. Its last lines: …`, and the ticket is not worked on. The board runs its setup command once in each new work folder of a ticket ([Kanban boards](boards.md#before-the-first-start)); the output of each run is in the server's log, in the terminal where LittleWhale runs.

- **`pnpm` is missing** (`pnpm: command not found` in the last lines): the Self-Improvement board's `npm run setup` needs `pnpm`. Install it (`npm install -g pnpm`) where the server's `PATH` finds it.
- **The network**: installing dependencies downloads packages. Check the connection; the board runs the command again at its next look.
- **It ran out of its time limit (15 minutes)**: it was stopped with everything it started. A slow first install is often the cause; the next try starts again.
- **It left changes that git lists** (`left changes that git lists in the work folder`, with the files): the command must change no file of the project. List what it makes in the project's `.gitignore`, or have it write outside the project.
- **Another reason**: read the last lines and the log, and put right what they name, often a Node.js version older than the one the project's `package.json` asks for. The command itself is the board's **Setup command**, in its settings; empty it to run nothing.

The board tries again by itself every thirty seconds and at every change; nothing else is needed once the cause is put right.

## A board's merge waits

`T-4 waits to be merged: …` in a board's status line means that your uncommitted changes in the board's directory touch files the merge would change. Commit them, or put them aside with `git stash`; the board merges within a minute and goes on. It never merges over your changes and never commits them.

## A board's ticket keeps coming back

A team called on a ticket ended without its verdict, and the board called it again. Open the ticket and read its **Calls**: each opens its run, whose journal shows where the team stopped. A model too small for the team's work often fails the same way each time; give that team's workflow a larger model, or set **Tries of a ticket without a verdict** in the board's settings so that such a ticket goes to Feedback after that many tries.

## A harness does not appear in the workflow palette

Only ready harnesses (green dot) appear: the harness must run at least one swarm. Open it in Harnesses and add a swarm.

## A workflow cannot be launched

It needs at least one harness and a start. Open it, add a harness, and check that one node carries the green **Start** tab.

## A harness cannot start in a run

The journal lists every problem, for example an agent without a model, a provider without a key, or an option the engine refuses. Fix the item named and send a new message, or **Restart** the run. For an agent without a model, as every predefined agent is, choose the model in the workflow's [Model option](workflows.md#options) (**Options** in its canvas, or **Model** in its run window) instead: a predefined agent cannot be changed.

## A tool is "left out" in a run

The journal says why. Common causes:

- the tool needs a model for another job (embeddings, images, speech…) that the harness does not set: add it under the harness's [models for other jobs](harnesses.md#models-for-other-jobs);
- the tool needs a program that is not installed, or another platform (desktop control works on macOS only);
- the tool is offered only when a harness option turns its feature on;
- the engine does not run that tool yet (see its window in [Tools](libraries.md#tools)).

## A command cannot run a tool that is installed

A command that ends in `Operation not permitted` for a file of the tool, or a tool that says it has no version or toolchain installed, ran under the **OS sandbox** with **What commands may read** set to **Environment and system**, and the tool keeps files where its program on your `PATH` does not lead: `~/.rustup`, `~/.pyenv`, an SDK, a package cache. Add that folder to **More folders commands may read**, and, when the tool looks for it in your home, its variable to **Extra variables** ([Harnesses](harnesses.md#safety)). A tool missing altogether is not on the `PATH` LittleWhale was started with.

## A pull request tool fails

The pull request tools need `git` and a run environment that is a git repository: `The working folder is not a git repository` means the environment's folder has no `.git` of its own. An error about the upstream means the harness's **Upstream repository** is missing, is not a repository, or cannot be read under the OS sandbox (set **What commands may read** to **Everything**). An error about the base branch names the branches there are: set **Base branch** to one of them. [Pull requests](pull-requests.md) explains the options.

## An agent keeps asking for approval

The harness's permissions decide what is asked. Answer **Always allow** with a longer scope, change the agent's permission mode from **While it runs** in the run's properties, or change the **Permission mode** and **Permission rules** options of the harness. For work with nobody there, **Approvals** → **Who approves** can leave it to [the agents themselves](harnesses.md#permissions). Writes outside the run's environment folder are refused or asked about in every mode: point the environment at the right folder instead.

## A small model loops, stalls, or writes tool calls as text

Use the **LittleWhale** preset, which repairs text tool calls and broken arguments, takes a tool away when the same call of it keeps failing, and nudges a stalled model. Then consider:

- fewer tools per agent, and shorter prompts;
- a lower **Step limit**;
- a second, larger model as fallback in the agent's models;
- the model's recommended sampling (Models → click the model).

## An agent forgets earlier instructions

Its context was compacted. Look at its context in the run's properties (how many times it compacted and how). Consider **Instruction pins**, which keep your latest standing instructions in view after compaction, a different **Compaction strategy**, **Conversation archive**, which keeps what was removed searchable, or a model with a larger context window.

## Everything is in a bad state

Right-click **My Little Whale** → **Reset to Factory Defaults** deletes everything you created, keeping your providers unless you tick **Delete providers also**. See [Data and settings on disk](data.md).

## Reporting a problem

Include the run's log folder (`~/.littlewhale/logs/<log group>/<run id>/`) when you report a problem; remove anything private from it first.
