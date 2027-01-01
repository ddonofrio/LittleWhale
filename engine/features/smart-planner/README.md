# smart-planner

## What it does

A small model left alone on a long job loses its place in the plan after a compaction, declares the work done with most of it open, drops everything when one part is blocked, or goes on into work nobody gave it. This feature takes the plan out of the agent that does the work. Beside each supervised agent, called the **Doer** here, a **planner** holds the goal and the tasks once the work has taken some minutes or tool calls; the harness moves the Doer from one task to the next by rule and holds its final answer until the work it can do is done.

- **The Doer** starts on its request at once and is told one task at a time. It has four tools: `task_done`, `task_cancel_request`, `task_change_request`, and `leave_pending`, which leaves something for whoever gave it the work. It has none that writes the plan.
- **The planner** is a side model request at chosen moments, with instructions and tools of its own. It reads what the Doer was asked, its chat, and its plan, and writes the goal and the tasks, asks or tells the Doer to keep to its task, judges a request to drop or change a task, judges the final answer, and says when it looks again. It trusts what the Doer says it did.
- **The harness** keeps one plan tree for the run, applies the rules, and calls the planner.

It is off in every preset.

## How to use it

Turn `smartPlanner` on for a harness, or for some of its agents in `agentOptions`. The task tools come with it; an agent need not list them.

| Option | Kind | Effect | Starts at |
|---|---|---|---|
| `smartPlanner` | toggle, per agent | The agent has a planner | off |
| `plannerStartsAfterMinutes` | 0–1440, or no limit | Minutes an agent works on what it was asked before its planner starts; until then it works as an agent without one. 0 has the planner from the start, no limit leaves the start to the calls | 5 |
| `plannerStartsAfterCalls` | 1–10 000, or no limit | The planner also starts once the agent has made more tool calls than this on what it was asked, if that comes first; no limit leaves the start to the minutes | 20 |
| `reviewAfterMinutes` | 1–1440 | Minutes after which it looks again, when it did not say. Doubled by each look that changed nothing | 10 |
| `longestUnreviewedMinutes` | 1–1440, or no limit | It looks after so many minutes at the latest, whatever it named and however often it found nothing | 30 |
| `answersRefusedByRule` | 0–100 | Final answers with open tasks sent back without asking the planner, since a task last ended | 1 |
| `answersWithoutWork` | 1–100 | Answers sent back in a row, with no tool call between them, before the next one goes through as it is | 3 |
| `callsBeforeSplit` | 1–100 000, or no limit | Calls on one task before the planner is asked whether the work is too much for one agent | 100 |
| `correctionsBeforeSplit` | 1–1000, or no limit | Corrections on one task (a question, a firm message, a refused request, an answer sent back; not help) before it is asked the same | 3 |
| `mostOpenTasks` | 1–1000, or no limit | The most open tasks a launched agent has ([below](#work-that-is-too-much-for-one-agent)). The lead has no limit | 10 |
| `compactionsBeforeReturn` | 1–100, or no limit | Compactions of a launched agent's context at which it is stopped and its work goes back ([below](#work-that-is-too-much-for-one-agent)); it is warned at each one before. The lead is never stopped so | 3 |
| `plannerWindowTokens` | 8000–2 000 000 | The most tokens of one review, or the model's own window when smaller | 100 000 |
| `plannerReplyTokens` | 1000–200 000, advanced | What of it is kept for the reply, at most a quarter | 16 000 |
| `plannerResultChars` | 100–100 000, advanced | Characters of each tool result, and of each call's arguments, that it reads; what a launched agent answered, left, or gave back is read whole | 800 |
| `plannerThinking` | toggle, advanced | Whether it thinks before it answers | on |
| `plannerRetries` | 0–100, or no limit, advanced | Answers of no use in a row (cut by the output limit, or with no tool called when one was owed) after which it is asked again before the review is given up. A planner that never gives a useful one holds its agent for good with no limit | 3 |
| `plannerTimeoutMinutes` | 1–1440, or no limit, advanced | How long its model may work on one review; the time its provider is away does not count | 30 |

Only `compactionsBeforeReturn` ends an agent that is at work, and never the lead. The others say when a planner is called, how much a launched agent is given, and when an agent that only repeats its answer is let go.

### When the planner is called

| Moment | Its job | Its tools |
|---|---|---|
| Before a step, once it has started, when a review is due: the first one, which writes the plan; after the minutes ([below](#when-it-looks-again)); after a message of the user; when a task has taken `callsBeforeSplit` calls or the agent was corrected `correctionsBeforeSplit` times | Keep the plan true to the work | `set_goal`, `write_tasks`, `add_tasks`, `mark_task`, `message_agent`, `split_work` (a launched agent only), `finish_review` |
| The agent's final answer, once the rules let it get that far | May it deliver? | `mark_task`, `add_tasks`, `let_through`, `send_back`, `split_work` |
| `task_cancel_request`, `task_change_request` | May the task be dropped, or changed? | `accept` or `accept_change`, `refuse` |
| After every compaction of an agent whose planner has started | What it needs to go on | `orient`, `split_work` (an agent whose compactions are counted only) |
| The compaction at which an agent's work goes back | What is done by now, and what is left, divided | `give_back` |

It is not called when `task_done` or `leave_pending` is.

### When the planner starts

Short work needs no plan, and each review is time the agent waits. So an agent has no planner until it has worked `plannerStartsAfterMinutes` on what it was asked, or made more than `plannerStartsAfterCalls` tool calls on it, whichever comes first. Until then it runs as an agent without a planner: no goal, no task, no review, no message, and no orientation after a compaction. The warning of a compaction, and the return of the work at the last one, need no plan and hold from the start.

**Whether an answer is judged depends on who it goes to.** One that goes to the agent that asked for the work is read at once by one that can launch again, so before the planner has started it goes as it is, whatever it says, and that work costs no planner request. One that goes to the person is always judged, from the first minute: it is all they read, and they may be away for hours. Only talk passes without a request: an answer of an agent that ran no tool in this piece of work and asks nothing, such as a greeting.

Judging an answer starts the planner. With no plan yet it compares the answer with what was asked, and its tools are `set_goal`, `write_tasks`, `let_through`, and `send_back`: when work is left it writes the plan as it sends the agent back, and otherwise none is written. That review is its first look, so the next one comes after `reviewAfterMinutes`, not at the next step nor when the minutes of the start have passed.

- **A piece of work** is what the agent was asked, from the request that starts it until the answer to it is delivered. An agent's first request starts one, and so does the first after a delivery. A message that comes in between, or after a turn that was stopped, belongs to the work in hand.
- **The minutes** run from the request that starts the piece of work: thinking, tool calls, and waiting for a subagent count. The time between a turn that was stopped and the next does not, nor the time a provider was away, from the agent or from a subagent it waits for ([offline-wait](../offline-wait/README.md) records it). A session continued in a new node counts from when that opened, unless it has a plan, whose planner goes on. They are looked at when a step starts, so a long step of thinking that ends in the answer starts no planner by itself.
- **The calls** are the agent's own on that piece of work, its task tools aside. They count for the start only.
- **The first review** comes before the next step. It writes the goal and the tasks from what was asked and from what the agent did: what is finished goes in `finished` of `write_tasks`, and is in the plan as done. A planner that ends it without a plan is told once to write one.

What still works without a planner:

- **The task tools are offered from the first request**, as the tools of a request never change in a turn. With no task, `task_done` says that there is nothing to report and to write the answer when the work is done, and the two requests say that how the work is done is the agent's to decide.
- **`leave_pending`** keeps the item, and whoever gave the work reads it with the answer. With `blocks_task` there is no task to end, so the agent is told to go on. With or without a planner, what the agent leaves again before its answer is delivered, the same but for case and spacing, is kept once: the answer says that it is left already and to go on with the other tools, and a task that it blocks still ends.
- **The plan tree** has the agent, under the task its parent's planner had that one on, and says when it delivered. So the parent's planner sees it under that task. The log has a `delivery` record with `how: "as-is"` when its answer was not judged and it ran a tool or left something.

### When it looks again

After `reviewAfterMinutes`. A review that changed nothing (no message, and the goal and the tasks as they were) doubles the time to the next, up to `longestUnreviewedMinutes`; one that told the agent something, changed the plan, sent an answer back, or refused a request brings it back. The planner may name the minutes itself when it ends a review, which holds for that once. The agent's calls make no review due, but where they are too many for one task (`callsBeforeSplit`).

### The final answer

An answer is held while the agent waits, so its parent, or the user, does not receive it. In order:

1. It goes to the agent that launched this one, whose planner has not started: it goes through as it is.
2. The agent ran nothing in this piece of work, has nothing open, and asks nothing: it only talked, and the answer goes through. When it asks something, a question mark ending a word, its planner judges: an agent that could start is sent back to decide what it can and leave the rest with `leave_pending`.
3. `answersWithoutWork` answers were sent back in a row with nothing done between: it goes through, its open tasks named.
4. The output limit cut the reply: that is no answer. The agent is told to go on, in a new turn, since DeepSeek Harness counts a turn with a cut reply as cut to its end; the message is still answered by the turn the work ends in (`turnContinues`, [host](../../host/README.md)).
5. Tasks are open: the first `answersRefusedByRule` are sent back by rule with the current task. Not those of an agent warned of its compactions, which was told that it may give back what it cannot finish: its planner is told so too, and judges.
6. The planner judges. Letting an answer through with tasks open, it is told once to settle them; if it insists they are given as not finished. When the agent ran nothing in this turn, it may only have answered a question, and the tasks stay open.

What goes through carries what is left: `Waiting for you:` with the items of `leave_pending`, and `Not finished:` with the tasks left. A subagent's comes after its answer in its parent's tool result; the lead's after its answer to the user. An answer whose planner failed goes through marked `(This answer was not reviewed: the planner failed.)`.

A turn that is stopped, fails, or was ended by a tool (a rejected approval, a structured answer) passes no gate.

### What an agent is told about its answer

Only an agent's last message reaches whoever gave it the work. So when its last task ends it reads that its next message is its answer, to whom it goes, and that it is the only one they read; when an answer was held it reads that what it wrote did not arrive and has to be written again, whole. The planner knows it too: it sends back an answer that points to another place. `task_done` keeps one line of an outcome (240 characters); an agent that puts its findings there is told that they belong in its answer.

### What the planner tells its agent

| `kind` of `message_agent` | When | What its frame adds |
|---|---|---|
| `help` | The agent is on its task, and the planner sees how it can get on | That it is help, to use as far as it fits; the task stays |
| `ask` | It may have left its task | The question whether it is still on it |
| `firm` | It clearly has | To stop, and go back to it or answer |

Help is no correction toward `correctionsBeforeSplit`: those count an agent losing its way, and one that needs advice is where it should be. A task it cannot get through shows in `callsBeforeSplit`. Each message costs the agent a step, so a planner is told to send one only for what the agent lacks and needs now.

### What it knows of its agent

The start of a planner's instructions, the same in every review of an agent so that the provider's cache holds it, says what the agent can do: a line for each of its tools, the first sentences of the tool's own description; under the tool that launches agents, a line for each it may launch; and what the agent itself is told about its folder, its commands' sandbox, and approvals ([environment-context](../environment-context/README.md)). It is told to say no more of a tool than its line does.

### What it reads of a launched agent

A planner reads the first `plannerResultChars` characters of a tool's result, and of a call's arguments, which keeps its reading small. The result of a launch it reads whole: the answer, what the agent left, and what it gave back. That is the outcome of the task the planner follows; an answer read in part looks unfinished, and what it says last is what is lost. The answer of a launch in the background reaches the parent later, as a message, and messages are read whole too. So is the agent's own final answer when its planner judges it.

### What a task is

A task is a title and a detail, and one thing to do: a planner is told that work that names two things is two tasks, however small they are. It is also told that what the agent has to say to whoever gave it the work is no task, as the agent does that by itself. Nothing enforces either: the plan takes the tasks as the planner writes them, up to [the most an agent has](#work-that-is-too-much-for-one-agent).

### How far a planner believes its agent

It believes what the agent says it did, and checks no work. It only compares a claim with the list of the agent's tools: an answer that reports something none of them could have shown, nor an agent it launched told, is sent back to say so and to leave it. A task is done when the result it names is there; tried without that result it is `blocked`, with what is missing, and does not hold up the others. The agent says the same with `leave_pending`. Whether a result is there is the models' word: the harness cannot check it.

### Work that is too much for one agent

An agent keeps its context small, so work that turns out larger than one agent goes back to whoever launched it, to be given to several. This holds for every launched agent, at any depth: one that launches others gets back what is too much for them, and gives back what is too much for it. The lead has nobody above it and takes its tasks one after another, so it keeps all it has; when a task of its is too large its planner writes it as several smaller ones.

**Too many tasks.** A launched agent has `mostOpenTasks` open tasks at most; ended ones do not count. When a call of its planner (`write_tasks`, `add_tasks`, or `mark_task` that takes up an ended one) leaves more, the first stay, in their order, the current one always among them, and the others leave the plan. The agent is not stopped, loses no step, and is told nothing.

- **The parent** reads the others under the agent's answer, each with its title and its detail, after a line that says that this was more work than one agent takes and that each is for a fresh agent. They are new work for it, not blocked tasks: they are not under `Not finished:`. When the agent is stopped to be split, they are among the parts.
- **The agent's planner** reads in the tool's answer what stayed and what went back, and sees the latter in the plan at every later review as no longer this agent's. A task that went back stays gone, also when room opens: written again under its title it is not taken. Other new tasks are, up to the number.
- **The parent's planner** reads what came back in the parent's chat, whole, as it does [the answer](#what-it-reads-of-a-launched-agent) before it.

**`split_work`.** A subagent whose planner calls it is stopped, and its parent reads, in place of an answer, what was finished and the parts to launch again to fresh subagents. The planner writes both in the call, from the chat as it stands: what it says is done is given in place of the plan's finished tasks, which are given only when it says nothing. Each part is all that a fresh agent knows of the work, so it names the place, the files, and its result.

**Too many compactions.** Only an agent that is lost or has too much on its hands fills its context again and again. The compactions of each launched agent are counted over its whole life, whatever it delivers meanwhile, in the plan tree, so a restart keeps the count. Several before one step of the agent count as one.

- **Before the number of `compactionsBeforeReturn`**, the agent reads after each one how many there were, that the work is very big for one agent, and that it may give it back: answer with what it did, ask for the rest to be split, and leave that with `leave_pending`. It comes after its planner's orientation, or alone when its planner has not started. The planner reads the count, and the number, at every review from then on, and right after a compaction it may call `split_work` in place of `orient`.
- **At that number** the agent is stopped as by `split_work`, and its parent reads why, what was finished, and what is left. The plan is as old as its last review, and the agent has worked since, so its planner is always asked, with `give_back`, in the one request that the orientation would have taken: from the plan and the chat it says what is done by now and divides the rest, as `split_work` does. When that fails, the parent reads the plan's finished and open tasks, or without a plan the agent's brief, and that they may be out of date and still have to be divided.

A command the agent left running goes on in both cases, and its parent is told of it ([long-commands](../long-commands/README.md)).

### Reading what the planner did

Every record is of type `plugin:littlewhale/smart-planner`, in the session's log and, in the Web interface, in the run's `<node>.trace.jsonl`. Those about an agent are in that agent's session and hold a `text` that says it in a line, which the trace view shows, with the thoughts of a review under it. The [journal](../../../docs/runs.md#what-the-planner-does) of a run shows them as entries of its own:

| `kind` | What it records |
|---|---|
| `review` | One review: `why`, and the `reason` in words; what was `shown` (messages, messages left out, tokens, window); what the planner `thought`, a text for each of its requests that thought, 16 000 characters of them at most; each tool call `decided`, `said`, `usage`, `requests`, `ms`, `error`, and the run's `overhead` so far |
| `held` | An answer sent back, `by` a `rule` or the `planner`, with the `message` |
| `told` | A message to the agent: its `task`, a `help`, an `ask`, a `firm` one, an `orientation`, or `compacted`, the warning of a compaction with their number in `compactions` |
| `task` | A task that ended (`done`, `cancelled`, or `blocked`), or was made current |
| `left` | An item left for the parent |
| `delivery` | An answer let through: `how` is `reviewed`, `unreviewed`, `stuck`, or `as-is`, and the line names the step |
| `split` | An agent stopped, with the parts; `compactions` when these ended it |
| `reviewing` | A review starts (`activity`, which the run's live line shows) |
| `plan` | A change of the plan tree, in the root's session (`change`), which a restart reads back, and from which the Web interface draws [the plan of a run](../../../docs/runs.md#the-plan) |

```sh
grep '"plugin:littlewhale/smart-planner"' <node>.trace.jsonl | jq -r '.data.text // empty'
```

Notices tell the client of the few moments a person should see: a planner that starts failing, an answer sent back by a planner, an agent stopped by its planner or for its compactions, an answer delivered unjudged, and the lead's delivery.

## How it works

| File | What it holds |
|---|---|
| [`tree.mjs`](tree.mjs) | The plan tree and its operations |
| [`rules.mjs`](rules.mjs) | When a review is due, the gate, what of a chat fits |
| [`decisions.mjs`](decisions.mjs) | What each tool call of a planner does |
| [`planner-texts.mjs`](planner-texts.mjs) | What a planner reads: its instructions, its tools, a review |
| [`texts.mjs`](texts.mjs) | What the agents, their parents, the user, and the log read |
| [`chat.mjs`](chat.mjs) | An agent's chat as its planner reads it, with what a launched agent answered, left, or gave back whole, rendered by [conversation-archive](../conversation-archive/README.md)'s `renderTurn` |
| [`planner.mjs`](planner.mjs) | One review: the side requests and their loop over tool calls |
| [`plugin.mjs`](plugin.mjs) | The hooks, the state, and the service `littlewhaleSmartPlanner` |
| [`tools-plugin.mjs`](tools-plugin.mjs) | The agent's four tools, with the texts of the [tool library](../../../tools/README.md) |

| Hook | What it does |
|---|---|
| `agent/pre-step`, after the rest of the chain | Opens the agent's plan at its first step, tied to its parent's current task; notes what it was asked; counts a compaction, runs the review or the orientation that is due or stops the agent, and adds what the agent is told as the last message |
| `agent/request` | The same for a compaction, when it came in the middle of a step, after the provider refused the prompt as too long |
| `tools/post-execute` | Counts calls; on a launch's result, adds what the subagent left, or puts the split in its place |
| `agent/turn-stopping`, registered at the first step so that it runs after the other features' | The gate; `agent.steer` sends the agent on |
| `session/event` | Follows the chat and the compaction-strategy records |
| `llm/stream` | On a planner's own requests, after the other features have set theirs: tools offered and free to be called, no reply limit on a server no catalog describes, thinking off when the option says so |

**A planner is not an agent.** It has no session, so nothing draws, compacts, or supervises it. Each review is built afresh from the plan, its notes, and the chat, on the harness's [auxiliary model](../auxiliary-model/README.md) or else the agent's own. The chat is given whole while it fits; beyond that its oldest messages are left out and the plan stands for them. It is kept apart from the agent's context, so what a compaction takes from the agent its planner still reads. The size is estimated on the high side and corrected by what the provider counts; a prompt the provider still finds too long is sent again with half the chat, until none is left.

**The agent waits** during a review, so a planner's request never runs beside one of the agent's, whose request fields share its session id.

**What a planner writes is taken or answered.** A small planner writes fields a tool does not have, such as a status inside a task of `write_tasks`. Those are not guessed at (in a real run `left` once meant blocked and once "still to do"): the answer says what was not taken and which tool does it, and `write_tasks` and `add_tasks` answer with the numbers of the open tasks, which `mark_task` takes. The same goes for a call that was refused. When such a call comes with the one that ends the review, the review stays open, once, so that the answer is read.

**A provider that is away** is waited for, by the rules and options of the agent's own requests ([offline-wait](../offline-wait/README.md), [model-request-retry](../model-request-retry/README.md), [stream-timeouts](../stream-timeouts/README.md); [`side-request.mjs`](../../runtime/side-request.mjs)). The review waits where it is, with what it had decided, and goes on; the agent is held meanwhile, so it neither goes on unreviewed nor delivers unjudged, and no option of the planner counts the wait or the retries.

**A planner that fails**, in a way that waiting does not cure (a request the provider refuses, a planner that decides nothing, a review past its time), stops nothing. What it had told its agent before it failed still reaches it. A review of a step is skipped and tried at the next one, then after 2, 4, 8 calls, up to 10; a request keeps the task as it is; an orientation is given without the planner's words; an answer with tasks open is held by the rule, up to `answersWithoutWork`, and one with none open goes through, marked.

**Its service**, `littlewhaleSmartPlanner`, tells another feature which task an agent is on and since when: `currentTask(agent)` gives `{ id, title, startedAt }`, or null. The [task-chronometer](../task-chronometer/README.md) feature reads it.

**The plan survives** compactions and restarts: it is folded from the root session's log by a session projection (`littlewhaleSmartPlanner`). The root agent's node has the key `root`, so a branch of a conversation keeps the plan. Each agent's tasks are also written as `todo/write` events of its session, which the trace draws as its plan.

## What it took from which project

Nothing was ported. The design is LittleWhale's, from issue 32; the [Smart Harness proposal](../../../docs/smart-harness-proposal.md) holds the research it grew from.

## Limits

- A launched agent that says it is done before its planner starts is believed by the harness: whether it is true is for the agent that launched it to see.
- Under Kilo Code's `<env>` block (`environmentBlock: "system-env"`) a planner is not told where its agent works: it reads the runtime context only.
- A planner acts between steps: an agent inside one long tool call is reviewed when the call returns.
- An agent that was held has already streamed its answer: a client that shows text as it is written shows it.
- The minutes and calls before the planner starts, counts since the last review, corrections, and a planner's chat are kept in memory. After a restart they start again, and the chat from what the agent's context still holds.
- A task that went back is known by its title: a planner that writes it again in other words gives it to the agent all the same.
- A task that went back reads as the planner wrote it. When its detail leans on what the agent had found, the next agent lacks that.
- A task's time runs on while the node is closed.
- The launch is followed for the `subagent` tool; agents that `workflow` or `ralph` start have planners, but what they leave reaches nobody by itself.
- A subagent launched in the background that ends in an error gives nothing of what it left.
