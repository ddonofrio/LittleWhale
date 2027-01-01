# Harnesses

A harness decides how its swarms run: the loop each agent turns in, its limits, how its context is managed, what it may do without asking, how it is kept safe, and what it connects to. The same agents behave very differently under different harnesses, which is why LittleWhale makes every behavior an option.

Open **My Little Whale** → **Harnesses**. The view works like every [collection view](desktop.md#collection-views): **Add Harness**, the **LittleWhale** and **Vendor** folders of predefined harnesses (each of another project's holds that project's preset, with the few changes its variant makes), **Duplicate** and **Delete** on right click, drag to reorder, **Sort Alphabetically** on the empty view. A **green dot** marks a harness that runs at least one swarm; only those can be placed in a [workflow](workflows.md).

## The harness form

The window opens wide enough for its two option panes and remembers the size you give it. **Confirm** or the close button saves; when the server refuses a value, the form says why under the options. A predefined harness is read-only: browse its options, and **Duplicate** it to make your own.

### Name

How the harness is shown in the palette of the workflow canvas.

### Models for other jobs

Some tools need a model that does not chat. For each such service you choose a provider and a model, or **None**:

| Service | Needed by tools that… |
|---|---|
| **Embeddings** | search by meaning (knowledge search, past conversation) |
| **Images** | generate or edit images |
| **Video** | generate video |
| **Speech** | turn text into audio |
| **Transcription** | turn audio into text |

Under each service the form says what it is for and which tools need it. A tool whose service has no model is not offered, and the run says so. The model can be picked from what the provider lists or typed.

### MCP servers

Connect [Model Context Protocol](https://modelcontextprotocol.io) servers to give agents their tools. Each server has:

- a **name**: its tools are called `mcp__<name>__<tool>`;
- a **title**, shown before its tools' descriptions;
- how it runs: a **local command** with its arguments (one per line) and its folder (the run's environment by default), or a **remote address**;
- **On**, to turn it on or off;
- which agents are given its tools: **Every agent** by default, or a selection;
- its **secrets**: environment variables for a local command, headers for a remote address.

Secrets are kept apart from the harness, in `~/.littlewhale/mcp-secrets.json`, readable only by your user. Once saved, the form only says that a secret is set; typing a new value replaces it.

### Swarms

Pick one or more [swarms](swarms.md), in order. Under each, read-only, is what the harness inherits from it and enforces: its agents and which start, whether agents switch their own model and effort, subagents (which, how many at once and in all, who stops whom), messages, and the memory table. Change those in the swarm itself.

### Options

Every option of LittleWhale's engine: more than 80 features with more than 270 options, in eleven groups.

**The bar** above the options holds:

- **Search**: filters options by the words of their label, help, feature, and group.
- **Presets**: sets every option at once (below).
- A **status line** saying where the values stand, such as "LittleWhale values" or "LittleWhale values, 3 changed": the nearest preset and how many options differ from it.
- **Changed only**: shows only options that differ from the nearest preset.
- **All options**: also shows the options few users change (a changed option always shows).

**The left pane** lists the groups. Open a group to see its features, each with the count of its changed options. Selecting a group shows its features; selecting a feature shows it alone; a search shows every match across groups.

**The right pane** shows each feature as a block: its title and summary, then one row per option with its label, its control, and its help underneath. Controls:

| Kind | Control |
|---|---|
| Toggle | A switch |
| Choice | A list |
| Number | A field, with **No limit** when the option allows it |
| Percent | A slider |
| Text | A field |
| List | An editor, one item per line |
| Rules | A table: add, remove, and move rows |

A **mark** beside an option means its value differs from the nearest preset; hovering says the preset's value, and clicking puts it back. An option that matters only when another option has some value is dimmed until it does, and says which.

**For each agent**: a feature whose options may differ per agent has this switch. Off, there is one set of values. On, there is an **Every agent** tab and one tab per agent of the harness's swarms; each agent's options read "Same as every agent" until you set them, and **Use every agent's** goes back. Turning the switch off drops the agents' own values.

Everything is reachable by keyboard: entries and tabs are buttons (arrow keys move between tabs), and Enter in a field does not confirm the form.

## Presets

A preset is a set of values for every option. Choosing one in **Presets** sets every option to its values and drops agents' own values, after asking when you had changed any. The harness keeps only the values, not the preset's name: the status line works out which preset they are nearest to.

| Preset | What it is | Use it for |
|---|---|---|
| **LittleWhale** (default) | Tuned for small models: tight limits, repairs of their mistakes, nudges back to work | Local and small models (9B–30B), or whenever a model stumbles on tool calls |
| **DeepSeek Harness** | Behaves as DeepSeek Harness does; what it lacks is off | Large models; DeepSeek models |
| **Kilo Code** | Behaves as Kilo Code does; what it lacks is off | Large coding models used the way a coding agent uses them |
| **Unsloth Studio** | Behaves as Unsloth Studio does; what it lacks is off | Chat-style use of local models |

Options added in a later version take the LittleWhale value until you set them. The [option reference](../engine/docs/options.md) lists every option with each preset's value.

## The option groups

What each group controls, feature by feature. The [option reference](../engine/docs/options.md) gives every option.

### Turns

| Feature | Controls |
|---|---|
| Turns | How a turn ends; what a message sent during a turn does (join the turn, wait for the next, or replace it); what stopping keeps |
| Step limit | How many steps a turn may take, whether the model is warned a few steps before they run out (LittleWhale warns at 5 left), and how it is brought to answer when they do. The number of steps and the warning may differ per agent, so a coordinator can stop after ten while a coder takes a hundred; each agent, a subagent too, counts its own |
| Tool call caps | How many times a tool may run in one turn, and how many steps in a row whose calls were all refused bring the model to answer without tools (**Refused steps before an answer**; LittleWhale: 3, so two such steps end nothing and the third does) |
| Parallel tool calls | How many of a step's tool calls run at once |
| Tool call time limit | How long one tool call may run. A subagent launch has no time limit: it lasts as long as the subagent works. Neither has a shell command while **Look in on long commands** is on |
| Long commands | Whether a shell command that takes long gives the turn back to its agent and keeps running, also in the background, how long it runs before the agent is told, and the longest wait a call may ask for. Off in every preset, on in Mini Coder |
| Tool presentation | Whether the model calls tools directly or writes programs that call them |

**Long commands** keeps an agent from sitting blind in front of a command. With **Look in on long commands** on, a command still running after two minutes (**Tell the agent after**) gives the turn back: the agent reads how long the command has run and what it printed, or that it printed nothing yet. It then waits again, stops it, or sends it to the background; until it does, it can run no other command and give no answer. LittleWhale never ends a command by itself, and there is no time limit. An agent that knows a command takes long may ask to be told later, up to an hour (**Longest wait a call may ask for**). Every agent with a shell gets the tools this takes, `job_output`, `job_kill`, and `job_background`, without your adding them.

A command in the background goes on while its agent does other things, and after its agent has answered: an agent about to answer is reminded of it once and confirms. Any other agent with a shell can read what it prints and stop it. Under the answer you read what is still running and for how long. It ends by itself, when you ask for it to be stopped, or when you stop the run.

### Tool calls

| Feature | Controls |
|---|---|
| Tool aliases | Tools an agent is offered under a name and parameters of their own, each running another of its tools with arguments filled from templates; it may replace the tool it runs. A call of an alias is allowed, asked about, refused, or hidden as the call of the tool it runs would be, by the permission rules, the environment folder, the shell-command policy, the network policy, and plan mode alike, and you are asked about it once. Set per agent; none in any preset |
| Strict tools | Whether each tool LittleWhale describes is declared strict, so a server that holds a model to its strict tools, such as LWIE, lets the model call only the tools it is offered, by their names and parameters. **Adaptive**, in every preset: a provider that refuses strict tools is sent the same request without them, once, and you read a notice that the model runs without strict tools for the rest of the run. **Always**: a refusal fails the request. **Off**: no tool is declared strict. Tools of MCP servers are never declared strict |
| Tool calls written as text | Runs tool calls a model wrote in its text, in the dialects of Hermes, Qwen, GLM, Gemma, Llama, Mistral, DeepSeek, Kimi, MiniMax, and LFM models, and drops the closing markup of a call when it is all the text of an answer that calls a tool |
| Tool call repair | Fixes slightly wrong tool names, broken or cut arguments, missing call ids |
| Output sanitizer | Rules that clean what the model writes before it is read: its text, a tool call's name, or its arguments, each by a pattern and its replacement; each change is recorded in the session. Set per agent; none in any preset |
| Malformed call breaker | Ends a turn after too many invalid calls in a row |
| Repeated tool calls | What happens when the same call is made again: a reminder, a question to you, or the call skipped. LittleWhale leaves **What counts as a repeat** Off, so a call that succeeded is never refused, however often it is made. Apart from that, and whatever that choice, **Failing calls before the tool is taken away** (LittleWhale: 3, so a call that keeps failing runs twice and the third is denied) takes the tool from the agent, for as long as **How long a tool stays taken away** says: until it runs another tool, or for the rest of the turn |
| Tool result notes | Tells the model when a tool that only reads, such as reading a file, keeps returning the same, so it will not change, or when a result had no room. A tool that acts, such as a command or a key pressed in a page, gets no note for answering the same |
| Nudges | Nudges a model that announces an action without taking it, or whose call failed |

### Model

| Feature | Controls |
|---|---|
| Sampling | The sampling each request is sent with (see [model settings](providers-and-models.md#model-settings-sampling)) |
| Reasoning | Whether models think by default, whether past thoughts are kept, the thinking budget |
| Reply length | The most tokens one reply may take. With **No limit**, a server of your own is sent none and writes until the model ends; an online provider LittleWhale has a catalog of is sent the model's own limit |
| Cut replies | Recovering a reply cut by its token limit. When the whole window filled up, the context is compacted and the model is asked again, whatever it was writing |
| Empty and blocked replies | Asking again for an empty reply; handling filtered replies |
| Structured output | Making the lead's answer a JSON object that fits a schema |
| Model request retries | Retries, waits between them, and handing over to the agent's next model. The requests made beside the agents, such as a planner's, are retried the same way |
| Answer time-outs | How long to wait for an answer to start or while it is silent |
| Offline wait | Waiting for a provider that is away to come back instead of ending the turn: one whose host cannot be reached, or whose host answers that it is not serving now (restarting, loading its model, no model loaded). A busy provider is not away. Everything in a run that asks a model waits so: the agents, their planners, summaries, and the decisions agents take for each other. Nothing is skipped or decided without the model meanwhile, and you are told once that it is away and once that it is back |
| Provider connections | Refusing addresses that are not providers; adapting requests to a provider |
| Auxiliary model | The model that titles, summaries, and other side requests go to |

### Context

How an agent's conversation is kept within its model's context window.

| Feature | Controls |
|---|---|
| Token budget | How tokens are estimated and how much of the window the prompt may use, keeping room for the reply |
| Compaction triggers | When to compact: over a threshold (a share of the window), after a provider overflow, on a model switch, or on request |
| Compaction strategy | How to free room (below) |
| Summary compaction, Rolling drop, Checkpoint reset, Verbatim tail | The settings of each strategy |
| Instruction pins | Keeps your latest standing instructions in view after compaction |
| Tool result limits | How much of one tool result the model reads; the rest is saved to a file it can read |
| Tool result pruning | Shrinks old tool results without a model call |
| Tool argument receipts | Replaces large arguments of past calls with short receipts |
| Compaction limits and refusals | How many compactions a turn may run, or no limit, and what happens when it still does not fit |
| Continue after compaction | Tells the model to go on after a compaction |
| Conversation archive | Keeps what compaction removed searchable: the agent has a tool to search it, `knowledge_search`, from its first compaction on |
| Images in context, Attachments in context | How images and attached files enter the context, and how many images stay |
| Knowledge injection | Gives the agent passages of its folder that match a new message, without a tool call |

Compaction strategies:

| Strategy | What it does | Default in |
|---|---|---|
| **Summary** | A model call condenses the older conversation into one summary | DeepSeek Harness, Kilo Code |
| **Drop oldest turns** | Drops whole old turns, tool calls with their results, until the prompt fits; no model call | |
| **Checkpoint** | Resets to the system prompt, your earlier instructions word for word, and the newest turn | LittleWhale |
| **Clip the middle** | Keeps the start and the end of the conversation and clips the middle | |
| **By provider** | Chooses the strategy by where the model runs | Unsloth Studio |

The message an agent is working on is kept: your newest message for the agent you speak to, and, for a subagent, what it was launched or continued to do. Two settings may shorten it: **Clip the middle** cuts a very long message, and a **Summary** whose kept part may start at any message or inside a turn (**Verbatim tail**, the DeepSeek Harness and Kilo Code presets) may retell it.

Past **Images kept in context** the oldest images leave an agent's context, half of that number at once and at least four. Each time, a local model reads most of the conversation again, so for an agent that takes many pictures raise the number as far as the model's window allows: a 1024×768 picture takes about 800 tokens. Mini Coder keeps 16; the LittleWhale preset, made for small windows, keeps 4.

### Prompt

| Feature | Controls |
|---|---|
| System prompt | How each agent's system prompt is assembled and in what order |
| Environment context | What an agent is told about where it works: its folder, what the sandbox lets its commands write and reach, and who approves its actions |
| Date and time | Where the date is told |
| Project instructions | Instruction files in the environment, such as `AGENTS.md`, and the harness's global instructions |
| Tool guidance | What the system prompt says about using tools |
| Tool texts | A tool's description, or one of its parameters', as one agent reads it in place of the library's. Set per agent; none in any preset |
| Skills and commands | Skills agents load when a task fits, and the slash commands you type in the journal |
| Memory | What agents remember across runs |
| Conversation reminders | A reminder when the agent or model answering changes |
| Reminders | Texts of your own the model reads at a moment: the start of the session, after a call of a tool, after a failed call, when steps are few, or when the context passes a share of the window. Set per agent; none in any preset |
| Untrusted content | Neutralizes chat-template markup in files, pages, and tool output |

### Permissions

| Feature | Controls |
|---|---|
| Permission mode | What an agent may do without asking (below) |
| Permission rules | Rules that allow, ask about, or refuse a tool call by what it names; sensitive and protected paths. A rule for a tool alias names the permission of the tool the alias runs, with a pattern of what that call names; a rule that names the alias itself is refused when the run starts |
| Environment | What happens when a tool call reaches outside the run's folder |
| Risk classifier | Which calls are risky enough to ask about in the Automatic mode |
| Approvals | Who approves a call that needs approval (below), the answers offered when you are asked, how long "always" lasts, how long an approval waits, and what happens with nobody to answer |

Permission modes:

| Mode | Behavior |
|---|---|
| **Read only** | Refuses every tool that changes something |
| **Ask** | Asks about everything except the agent's notes, plans, and context |
| **Automatic** | Lets ordinary work run and asks about what the risk classifier finds risky (LittleWhale's default) |
| **Rules** | Only the permission rules decide (DeepSeek Harness's and Kilo Code's default) |
| **Off** | Allows everything, but still classifies shell commands that run without OS isolation |
| **Full access** | Allows everything |

In every mode, the environment feature decides first: writes outside the run's folder are refused or asked about. The mode can differ per agent, and you can change it for a live agent from the run's properties if the harness allows it.

**Who approves** is **The user** in every preset: the call waits for your answer. For work with nobody there, choose **The agents themselves**, and you are never asked: the agent that launched a subagent allows or refuses its call, with one request to its model, and a lead agent's own call runs at once. The other options of **Approvals** then do nothing. The journal says each decision and why, and the trace keeps it. What a rule refuses is still refused. A lead then does whatever it would have asked about, so keep the OS sandbox on. Questions an agent asks you on purpose still wait for you: turn off **Questions to the user** as well. [Mini Coder](mini-coder.md) is the one predefined harness that works this way.

### Safety

| Feature | Controls |
|---|---|
| OS sandbox | The sandbox shell commands run under: what they may read and write, the `.git` folder, which processes they see and stop, whether a command may ask for more |
| Shell command policy | Commands a shell may never run; screening of inline Python |
| Process environment | Environment variables and resource limits of processes tools start, and where global installs go |
| Network egress | Where shell commands and web tools may reach |
| Secret redaction | Credentials in tool results reach the model as `[redacted]` |
| Read before edit | A file must be read before it is changed, and read again if it changed since; a file no longer there is created again by a write |

Under OS isolation, shell commands may write only inside the run's environment folder and in a short private folder for sockets that the sandbox makes for that environment in `/tmp` and names to them as `XDG_RUNTIME_DIR` (so they can run programs, such as a project's tests, that open a local socket); the rest of `/tmp` stays closed to them.

**Shell tools of the run's own**, off in every preset and on in [Mini Coder](mini-coder.md), makes the commands that look at processes work under macOS's sandbox: `ps`, `top`, `pgrep`, `pkill`, `killall`, and `kill` show and stop what the run started, a server an earlier command left running included, and nothing else. It also closes what the sandbox otherwise leaves open: with it off, a command can stop any process of yours and open a file or an application on your screen. `mktemp` then makes its files in the run's temporary folder.

**Blocked commands** says when the names in the **Blocked command list** are refused. Under **What the sandbox does not contain**, which only Mini Coder uses, a command runs when the sandbox already decides what it can do: `rm` in any form, recursive included, deletes only inside the run's folder, and asks nobody. The rest, such as `sudo`, are refused with what to do instead.

**What commands may read** is either **Everything** you can read, or **Environment and system**: the run's folder, the system's folders, and your tools. Your tools are the programs on your `PATH`, wherever they are installed, with the installation each belongs to, so `node`, `npm`, or `uv` run even when they live in your home folder. They are open for reading only, and the rest of your home, your keys and LittleWhale's own folder included, stays closed. A tool that keeps files somewhere its program does not lead to, such as the toolchains in `~/.rustup` or `~/.pyenv`, needs that folder in **More folders commands may read**; everything in a folder you list can be read, so list none that holds keys or passwords. When **Environment variables** is the short list (below), such a tool also needs to be told where the folder is, in **Extra variables**: `RUSTUP_HOME=/Users/me/.rustup`.

When the run's folder is a linked git worktree (a folder `git worktree add` made, whose git data lives in the main repository's `.git` folder), commits from it fail under OS isolation, since that folder is outside the run's. **Commits from a git worktree**, off in every preset and set per agent, lets such an agent's commands write what a commit needs there: the worktree's own index, new objects, and the one branch the worktree has checked out when the agent's first command runs. Hooks, the repository's configuration, the main checkout, the worktree's own HEAD, and every other branch stay closed, so the agent cannot switch the worktree to another branch, and `git checkout <other branch>`, `git rebase`, `git tag`, `git branch`, `git stash`, and `git gc` are refused. **.git read-only**, when on, wins; in a folder that is not a linked worktree the option changes nothing. It works on macOS only: under Linux's sandbox (bubblewrap) a commit could not move its branch, so nothing is granted there, and you are told so once per run. The agents of every [Kanban board](boards.md) team that works in a folder of its own (all but Viability, the Architect, and the Product manager) have it on, since that folder is a git worktree of the board's directory.

When **Environment variables** is **A short list, with a home of its own**, a command's home folder (`HOME`) is `.littlewhale/home` inside the environment, beside its temporary folder `.littlewhale/tmp`, so the files programs keep in a home folder (npm's cache, macOS's `Library`, git's `.gitconfig`) stay out of your project; with **The engine's, scrubbed**, it is your own home folder. **Global installs in that home** sends there what `npm install -g`, `pnpm add -g`, `pip install`, and `gem install` install, which the sandbox otherwise refuses, and commands find it by name.

### Files

| Feature | Controls |
|---|---|
| File history and revert | Records what each turn changed, so you can see diffs and revert to before any turn ([Runs](runs.md#changes-by-turn)) |
| Edit feedback | Runs formatters after a change and adds a language server's errors to the result |
| Lifecycle hooks | Commands that run at moments of a run and may block a prompt or tool call, add context, or keep a turn going |
| Project folder | Each session's folder inside the environment, and git worktrees |

### Agents

| Feature | Controls |
|---|---|
| Agents | Whether each agent may start a run, be launched, or both |
| Subagents | How agents launch others: how deep, with what context and model, how the answer comes back |
| Messages between agents | How agents message, wait for, and stop each other |
| Shared memory | What a swarm's agents share, as its memory table allows |
| Questions to the user | Whether an agent may stop to ask you questions, and how long it waits |
| Todo list | An agent's plan as a list of steps |
| Plan mode | A session that explores and writes a plan for you to review before anything changes |
| Goals | One goal per session that the agent works toward in automatic rounds until done, blocked, or paused |

### Smart

| Feature | Controls |
|---|---|
| Smart Planner | Whether an agent has a planner beside it that holds its goal and its tasks, when that planner looks at the work, and how early answers are held |
| Task Chronometer | Whether an agent is told, every so many minutes, how long it has been on its current task |

**Smart Planner** is for long work with small models. It is off in every preset, and **Smart Planner** may be set per agent. With it, the agent starts on what you ask at once, and when the work grows long its planner writes the goal and the tasks as the work shows them. The agent is told one task at a time and reports each with a tool of its own; it can ask its planner to drop or change a task, and leave for you what only you can resolve while it goes on with the rest. An answer it gives with work still open is not delivered: it is sent back. The answer you receive ends with what waits for you and what was not finished, if anything. After its context is compacted, it is told the goal, what is done, and what it was doing.

An agent has no planner until it has worked five minutes on what it was asked or made more than 20 tool calls, whichever comes first, so short work is not planned. After that the planner looks before the agent's next step, writes down what is done and what is left, and judges the answer. **Planner starts after** changes the five minutes and **Or after more than** the 20 calls; with **No limit** either is left out.

An answer that goes to you is always judged by the planner, however early it comes, as you may be away for hours: a question the agent can settle itself, or a "done" with work left, is sent back. Plain talk, with nothing done and nothing asked, is not judged. The answer of a subagent goes as it is to the agent that launched it until the subagent's planner has started: that agent reads it and can launch again.

The time you leave the work stopped, and the time the provider is away, do not count.

Each agent has its own planner, the subagents too, and what a subagent leaves goes to the agent that launched it. A planner that finds a subagent's work too much for one agent stops it and has it launched again in parts.

A subagent has ten open tasks at most, so that it holds little at a time. When its planner finds more, the subagent keeps the first ten and works on, and the agent that launched it gets the others back with the answer, to give to fresh subagents. The agent you talk to has no such limit. **Open tasks of a launched agent at most** changes the number, and **No limit** turns it off.

A subagent whose context is compacted again and again has too much for one agent. After the first and the second time it is told so, and that it may give the work back to be split; its planner is told too. At the third it is stopped. Its planner then says from its chat what is done by now and divides what is left, and the agent that launched it reads both, to launch the parts again to several fresh subagents; a notice tells you. If the planner fails, that agent reads the plan as it was last written, and that it may be out of date. **Compactions before the work goes back** changes the number, and **No limit** turns it off. The agent you talk to is never stopped so.

A planner runs on the harness's auxiliary model, or else on the agent's own, and the agent waits while it reads. Of a long tool result it reads only the start, but what a subagent of its agent answered it reads whole. It looks again after the minutes of **Review after**, unless it names a time itself. Each look that changes nothing doubles the time to the next, up to **Longest without a review**; one that corrects something brings it back. Of the numbers, only **Compactions before the work goes back** ends an agent that is at work. When the provider goes away in the middle of a review, the review waits for it as **Offline wait** says, and goes on from where it was. **Useless planner answers asked again** and **Longest review** are for a planner whose model answers but never decides: after them the agent goes on without that review. What each planner decided, and why it was called, is in the agent's [trace](runs.md#right-the-properties).

**Task Chronometer** gives an agent a sense of time: after a tool call it is told, for instance, that it has been working on its current task for 15 minutes. Each task and each agent has its own time. It needs a Smart Planner, which gives the agent its tasks.

### Integrations

| Feature | Controls |
|---|---|
| MCP servers | Offering the tools of the harness's MCP servers |
| Client tools | Tools the client runs itself |
| Scheduled tasks | Tasks an agent schedules for later ([Schedules](schedules-and-logs.md#schedules)) |
| Background jobs | Commands run in the background, and whether a finished one wakes its agent |
| Web search | Where `web_search` and research search: a public results page, the encyclopedia, or your own search server |
| Pull requests | Where internal pull requests are recorded, which repository they start from and are delivered to, the base branch, branch names, and the commits' author ([Pull requests](pull-requests.md)) |
| Computer use | Whether agents may see and control this computer's desktop (macOS only) |
| Browser agent | Whether agents drive a browser, shown or not, and what they may do on each site |
| Deep research | Research runs that plan, search, read, and write a cited report |

An agent's browser opens files of the run's folder as pages, such as a page the agent wrote and wants to check. A project that needs a server works too: a page served by a server the run's agents started with shell commands under the OS sandbox opens and is used without asking, as a file is, with nothing to write in **Local addresses**. Any other address of this computer, LittleWhale's own included, stays closed unless you name it there. **Scripts in its own pages**, **Block** in every preset and set per agent, decides whether `browser_evaluate` may run in either kind of page: on **Allow** it runs without asking, so a model that cannot see images can still read a canvas's colours, measure an element, or read a value twice a moment apart; on **Block** it is refused, and the agent reads the page as text instead. Nobody sees the script before it runs. It reaches the folder's other files, read only, and the addresses the browser may open: any public site, the **Local addresses** named, and, when the website access policy is set, only the sites that policy allows. A file's page opens no WebSocket. A site's page, even one the agent reached from its own page, keeps the site permissions.

### Sessions

| Feature | Controls |
|---|---|
| Session store | How long sessions are kept, whether agents may search past ones, importing another tool's transcript |
| Session titles | A short title for each conversation |
| Cost accounting | Tokens and cost per turn, agent, and node, shown in the run's statistics |

## Validation

When you save, the server checks the option values, the models for other jobs, and the MCP servers with the engine, and refuses invalid ones, saying which. A harness incomplete in other ways (no swarm, an agent without a model) is saved anyway; a run that cannot start it lists every problem in its journal.
