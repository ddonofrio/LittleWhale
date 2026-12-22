# smart-planner

## What it does

A small model left alone on a long job loses its place in the plan after a compaction, declares the work done with most of it open, drops everything when one part is blocked, or goes on into work nobody gave it. This feature takes the plan out of the agent that does the work. Beside each supervised agent, called the **Doer** here, a **planner** holds the goal and the tasks; the harness moves the Doer from one task to the next by rule and holds its final answer until the work it can do is done.

- **The Doer** starts on its request at once and is told one task at a time. It has four tools: `task_done`, `task_cancel_request`, `task_change_request`, and `leave_pending`, which leaves something for whoever gave it the work. It has none that writes the plan.
- **The planner** is a side model request at chosen moments, with instructions and tools of its own. It reads what the Doer was asked, its chat, and its plan, and writes the goal and the tasks, asks or tells the Doer to keep to its task, judges a request to drop or change a task, judges the final answer, and says when it looks again. It trusts what the Doer says it did.
- **The harness** keeps one plan tree for the run, applies the rules, and calls the planner.

It is off in every preset.

## How to use it

Turn `smartPlanner` on for a harness, or for some of its agents in `agentOptions`. The task tools come with it; an agent need not list them.

| Option | Kind | Effect | Starts at |
|---|---|---|---|
| `smartPlanner` | toggle, per agent | The agent has a planner | off |
| `firstReviewStep` | 1–1000 | The step of a piece of work before which the planner first looks; a subagent that answers sooner has none | 4 |
| `firstReviewMinutes` | 1–1440, or no limit | It also first looks before any later step once the agent has worked this long on the piece of work; no limit counts steps only | 2 |
| `reviewEveryStepUntilPlanned` | toggle | Once it has come in, the planner looks after every step until there are a goal and tasks for the work in hand | on |
| `reviewAfterCalls` | 1–1000 | Tool calls after which it looks again, when it did not say | 10 |
| `reviewAfterMinutes` | 1–1440 | Minutes after which it looks again, when it did not say | 10 |
| `longestUnreviewedCalls` | 1–10 000, or no limit | It looks after so many calls at the latest, whatever it asked | 30 |
| `longestUnreviewedMinutes` | 1–1440, or no limit | It looks after so many minutes at the latest | 30 |
| `answersRefusedByRule` | 0–100 | Final answers with open tasks sent back without asking the planner, since a task last ended | 1 |
| `answersWithoutWork` | 1–100 | Answers sent back in a row, with no tool call between them, before the next one goes through as it is | 3 |
| `callsBeforeSplit` | 1–100 000, or no limit | Calls on one task before the planner is asked whether the work is too much for one agent | 100 |
| `correctionsBeforeSplit` | 1–1000, or no limit | Corrections on one task (a question, a firm message, a refused request, an answer sent back; not help) before it is asked the same | 3 |
| `plannerWindowTokens` | 8000–2 000 000 | The most tokens of one review, or the model's own window when smaller | 100 000 |
| `plannerReplyTokens` | 1000–200 000, advanced | What of it is kept for the reply, at most a quarter | 16 000 |
| `plannerResultChars` | 100–100 000, advanced | Characters of each tool result, and of each call's arguments, that it reads | 800 |
| `plannerThinking` | toggle, advanced | Whether it thinks before it answers | on |
| `plannerRetries` | 0–100, or no limit, advanced | Answers of no use in a row (cut by the output limit, or with no tool called when one was owed) after which it is asked again before the review is given up. A planner that never gives a useful one holds its agent for good with no limit | 3 |
| `plannerTimeoutMinutes` | 1–1440, or no limit, advanced | How long its model may work on one review; the time its provider is away does not count | 30 |

None of these ends work that is going on: they say when a planner is called, and when an agent that only repeats its answer is let go.

### When the planner is called

| Moment | Its job | Its tools |
|---|---|---|
| Before a step, from `firstReviewStep` on, when a review is due: every step until there is a plan; after the calls or minutes it asked for; after a message of the user; when a task has grown long or the agent was corrected often | Keep the plan true to the work | `set_goal`, `write_tasks`, `add_tasks`, `mark_task`, `message_agent`, `split_work` (a launched agent only), `finish_review` |
| The agent's final answer, once the rules let it get that far | May it deliver? | `mark_task`, `add_tasks`, `let_through`, `send_back`, `split_work` |
| `task_cancel_request`, `task_change_request` | May the task be dropped, or changed? | `accept` or `accept_change`, `refuse` |
| After every compaction of the agent | What it needs to go on | `orient` |

It is not called when `task_done` or `leave_pending` is.

### When the planner comes in

Work of a question or two needs no plan, so the planner first looks before the agent's `firstReviewStep`-th step of the piece of work in hand, or before any step after the first once the agent has worked `firstReviewMinutes` on it, whichever comes first. With the starting values, 4 and 2, an agent that answers after one or two quick steps of tool calls has no planner; one whose first launch of another agent took six minutes has it before its second step.

- **A step** is one request of the agent's model that ends in tool calls or in an answer. Several tool calls in one reply are one step, the final answer is a step too, and a request sent again after a failure is the same step.
- **A piece of work** is what the agent was asked, from the request that starts it until the answer to it is delivered. An agent's first request starts one, and so does the first after a delivery. A message that comes in between, or after a turn that was stopped, belongs to the work in hand.
- **The minutes** run from the request that starts the piece of work: thinking, tool calls, waiting for a subagent, and a turn that was stopped all count. The time a node is closed does not: a session continued counts from when it opened. They are looked at when a step starts, so a long step of thinking that ends in the answer starts no planner.

**Who judges the answer of short work is the one who asked for it, if they are there to read it.**

- A subagent's answer is read by the agent that launched it, which can judge it and launch again. So before its planner comes in it goes as it is, whatever it says, with what the subagent left. No planner is called, its task tools answer that there is no task list, and after a compaction it is told where it is without a planner's words. Its node of the plan says that it delivered, so its parent's planner sees it under the task it served, and the log has a `delivery` record with `how: "as-is"` when it ran a tool or left something.
- An answer to the user is read by nobody while the work goes on, so the planner stands in: it judges the answer however short the work was, when the agent ran a tool in this piece of work or asks something. Plain talk goes through without it. Once the planner has judged one, the agent has the tasks it wrote, and its steps are still reviewed only once the planner would have come in by itself.

With 1, the planner looks from the end of the first step on, for every agent.

### The final answer

An answer is held while the agent waits, so its parent, or the user, does not receive it. In order:

1. It is a subagent's, whose planner has not come in: it goes through as it is, unless the output limit cut it after work (4).
2. The agent ran nothing in this piece of work, has nothing open, and asks nothing: it only talked, and the answer goes through. When it asks something, a question mark ending a word, its planner judges: an agent that could start is sent back to decide what it can and leave the rest with `leave_pending`.
3. `answersWithoutWork` answers were sent back in a row with nothing done between: it goes through, its open tasks named.
4. The output limit cut the reply: that is no answer. The agent is told to go on, in a new turn, since DeepSeek Harness counts a turn with a cut reply as cut to its end; the message is still answered by the turn the work ends in (`turnContinues`, [host](../../host/README.md)).
5. Tasks are open: the first `answersRefusedByRule` are sent back by rule with the current task.
6. The planner judges. Letting an answer through with tasks open, it is told once to settle them; if it insists they are given as not finished. When the agent ran nothing in this turn, it may only have answered a question, and the tasks stay open.

What goes through carries what is left: `Waiting for you:` with the items of `leave_pending`, and `Not finished:` with the tasks left. A subagent's comes after its answer in its parent's tool result; the lead's after its answer to the user. An answer whose planner failed goes through marked `(This answer was not reviewed: the planner failed.)`.

A turn that is stopped, fails, or was ended by a tool (a rejected approval, a structured answer) passes no gate.

### What an agent is told about its answer

Only an agent's last message reaches whoever gave it the work. So when its last task ends it reads that its next message is its answer, to whom it goes, and that it is the only one they read; when an answer was held it reads that what it wrote did not arrive and has to be written again, whole. The planner knows it too: it sends back an answer that points to another place, and writes no task for giving the answer. `task_done` keeps one line of an outcome (240 characters); an agent that puts its findings there is told that they belong in its answer.

### What the planner tells its agent

| `kind` of `message_agent` | When | What its frame adds |
|---|---|---|
| `help` | The agent is on its task, and the planner sees how it can get on | That it is help, to use as far as it fits; the task stays |
| `ask` | It may have left its task | The question whether it is still on it |
| `firm` | It clearly has | To stop, and go back to it or answer |

Help is no correction toward `correctionsBeforeSplit`: those count an agent losing its way, and one that needs advice is where it should be. A task it cannot get through shows in `callsBeforeSplit`. Each review names the agent's tools, so that the planner asks for what they can do.

### How far a planner believes its agent

It believes what the agent says it did, and checks no work. It only compares a claim with the list of the agent's tools: an answer that reports something none of them could have shown, nor an agent it launched told, is sent back to say so and to leave it. A task is done when the result it names is there; tried without that result it is `blocked`, with what is missing, and does not hold up the others. The agent says the same with `leave_pending`. Whether a result is there is the models' word: the harness cannot check it.

### Work that is too much for one agent

A subagent whose planner calls `split_work` is stopped, and its parent reads, in place of an answer, what was finished and the parts to launch again to fresh subagents. The lead has nobody above it, so its planner writes the task as several smaller ones instead.

### Reading what the planner did

Every record is of type `plugin:littlewhale/smart-planner`, in the session's log and, in the Web interface, in the run's `<node>.trace.jsonl`. Those about an agent are in that agent's session and hold a `text` that says it in a line, which the trace view shows, with the thoughts of a review under it. The [journal](../../../docs/runs.md#what-the-planner-does) of a run shows them as entries of its own:

| `kind` | What it records |
|---|---|
| `review` | One review: `why`, and the `reason` in words; what was `shown` (messages, messages left out, tokens, window); what the planner `thought`, a text for each of its requests that thought, 16 000 characters of them at most; each tool call `decided`, `said`, `usage`, `requests`, `ms`, `error`, and the run's `overhead` so far |
| `held` | An answer sent back, `by` a `rule` or the `planner`, with the `message` |
| `told` | A message to the agent: its `task`, a `help`, an `ask`, a `firm` one, or an `orientation` |
| `task` | A task that ended (`done`, `cancelled`, or `blocked`), or was made current |
| `left` | An item left for the parent |
| `delivery` | An answer let through: `how` is `reviewed`, `unreviewed`, `stuck`, or `as-is`, and the line names the step |
| `split` | An agent stopped, with the parts |
| `reviewing` | A review starts (`activity`, which the run's live line shows) |
| `plan` | A change of the plan tree, in the root's session (`change`), which a restart reads back, and from which the Web interface draws [the plan of a run](../../../docs/runs.md#the-plan) |

```sh
grep '"plugin:littlewhale/smart-planner"' <node>.trace.jsonl | jq -r '.data.text // empty'
```

Notices tell the client of the few moments a person should see: a planner that starts failing, an answer sent back by a planner, an agent stopped to be split, an answer delivered unjudged, and the lead's delivery.

## How it works

| File | What it holds |
|---|---|
| [`tree.mjs`](tree.mjs) | The plan tree and its operations |
| [`rules.mjs`](rules.mjs) | When a review is due, the gate, what of a chat fits |
| [`decisions.mjs`](decisions.mjs) | What each tool call of a planner does |
| [`planner-texts.mjs`](planner-texts.mjs) | What a planner reads: its instructions, its tools, a review |
| [`texts.mjs`](texts.mjs) | What the agents, their parents, the user, and the log read |
| [`chat.mjs`](chat.mjs) | An agent's chat as its planner reads it, rendered by [conversation-archive](../conversation-archive/README.md)'s `renderTurn` |
| [`planner.mjs`](planner.mjs) | One review: the side requests and their loop over tool calls |
| [`plugin.mjs`](plugin.mjs) | The hooks, the state, and the service `littlewhaleSmartPlanner` |
| [`tools-plugin.mjs`](tools-plugin.mjs) | The agent's four tools, with the texts of the [tool library](../../../tools/README.md) |

| Hook | What it does |
|---|---|
| `agent/pre-step`, after the rest of the chain | Opens the agent's plan at its first step, tied to its parent's current task; notes what it was asked; runs the review or the orientation that is due, and adds what the agent is told as the last message |
| `agent/request` | Gives the orientation when a compaction came in the middle of a step, after the provider refused the prompt as too long |
| `tools/post-execute` | Counts calls; on a launch's result, adds what the subagent left, or puts the split in its place |
| `agent/turn-stopping`, registered at the first step so that it runs after the other features' | The gate; `agent.steer` sends the agent on |
| `session/event` | Follows the chat and the compaction-strategy records |
| `llm/stream` | On a planner's own requests, after the other features have set theirs: tools offered and free to be called, no reply limit on a server no catalog describes, thinking off when the option says so |

**A planner is not an agent.** It has no session, so nothing draws, compacts, or supervises it. Each review is built afresh from the plan, its notes, and the chat, on the harness's [auxiliary model](../auxiliary-model/README.md) or else the agent's own. The chat is given whole while it fits; beyond that its oldest messages are left out and the plan stands for them. It is kept apart from the agent's context, so what a compaction takes from the agent its planner still reads. The size is estimated on the high side and corrected by what the provider counts; a prompt the provider still finds too long is sent again with half the chat, until none is left.

**The agent waits** during a review, so a planner's request never runs beside one of the agent's, whose request fields share its session id.

**What a planner writes is taken or answered.** A small planner writes fields a tool does not have, such as a status inside a task of `write_tasks`. Those are not guessed at (in a real run `left` once meant blocked and once "still to do"): the answer says what was not taken and which tool does it, and `write_tasks` and `add_tasks` answer with the numbers of the open tasks, which `mark_task` takes. The same goes for a call that was refused. When such a call comes with the one that ends the review, the review stays open, once, so that the answer is read.

**A provider that is away** is waited for, by the rules and options of the agent's own requests ([offline-wait](../offline-wait/README.md), [model-request-retry](../model-request-retry/README.md), [stream-timeouts](../stream-timeouts/README.md); [`side-request.mjs`](../../runtime/side-request.mjs)). The review waits where it is, with what it had decided, and goes on; the agent is held meanwhile, so it neither goes on unreviewed nor delivers unjudged, and no option of the planner counts the wait or the retries.

**A planner that fails**, in a way that waiting does not cure (a request the provider refuses, a planner that decides nothing, a review past its time), stops nothing. What it had told its agent before it failed still reaches it. A review of a step is skipped and tried at the next one, then after 2, 4, 8 calls, up to `reviewAfterCalls`; a request keeps the task as it is; an orientation is given without the planner's words; an answer with tasks open is held by the rule, up to `answersWithoutWork`, and one with none open goes through, marked.

**Its service**, `littlewhaleSmartPlanner`, tells another feature which task an agent is on and since when: `currentTask(agent)` gives `{ id, title, startedAt }`, or null. The [task-chronometer](../task-chronometer/README.md) feature reads it.

**The plan survives** compactions and restarts: it is folded from the root session's log by a session projection (`littlewhaleSmartPlanner`). The root agent's node has the key `root`, so a branch of a conversation keeps the plan. Each agent's tasks are also written as `todo/write` events of its session, which the trace draws as its plan.

## What it took from which project

Nothing was ported. The design is LittleWhale's, from issue 32; the [Smart Harness proposal](../../../docs/smart-harness-proposal.md) holds the research it grew from.

## Limits

- A subagent that says it is done within its first three steps is believed by the harness: whether it is true is for the agent that launched it to see.
- A planner acts between steps: an agent inside one long tool call is reviewed when the call returns.
- An agent that was held has already streamed its answer: a client that shows text as it is written shows it.
- The steps before the planner comes in, counts since the last review, corrections, and a planner's chat are kept in memory. After a restart they start again, and the chat from what the agent's context still holds.
- A task's time runs on while the node is closed.
- The launch is followed for the `subagent` tool; agents that `workflow` or `ralph` start have planners, but what they leave reaches nobody by itself.
- A subagent launched in the background that ends in an error gives nothing of what it left.
