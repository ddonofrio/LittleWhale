# Agent training

Agent training trains one agent of a workflow, in its place there, for one model: it changes everything around the model (the agent's prompt, its tools, what it reads about them, the harness's options, the other agents and nodes of the workflow, and its arrows) and nothing in the model. Each run of a problem is a run of the whole workflow the agent is in, as yours would be. A strong model does the workflow's work first, as the reference, and the agent is adjusted round by round until the output of your model comes near it, with as few failures in the use of tools as it can.

Why LittleWhale trains agents is in [the maxims](maxims.md#agent-training). This page says how: the first sections are what you need to train one agent, and [How the method works](#how-the-method-works) gives the detail.

## Opening it

Click the **Agent training** icon on [Advanced View](desktop.md#the-desktops) (two weights on a bar), or open **My Little Whale** → **Agent training**, in the **Build** section of the sidebar. The view works like the other [collection views](desktop.md#collection-views):

- **New Training** comes first and opens an empty set-up.
- Your trainings follow, newest first, and LittleWhale's predefined ones are in the **LittleWhale** folder.
- Each tile shows the training's name and, under it, its line: the agent and the model trained, every other model used, the rounds, the nearness reached, and where it stands (see [A workflow's trainings](#a-workflows-trainings)).
- Its dot pulses green while it trains, is green once it finished with its gain shown, dark once it finished without, and grey while it is stopped.
- Right-click a training for **Open**, **Duplicate**, and **Delete**. A predefined training, or one that is training, cannot be deleted.

Each training opens in a window of its own, titled with its name: the cards of its set-up on the left, the **Training preview** on the right.

## The set-up

### What is trained

*Choose the workflow, the agent, and the model to train.*

| Field | What it is |
|---|---|
| **Workflow** | The workflow the agent works in |
| **Agent** | An agent that leads a harness of the workflow, shown as `<agent> in <node>`. When the workflow has only one, it is chosen for you |
| **Model to train** | The model the agent will run on. Choosing a workflow fills it with the workflow's [Model option](workflows.md#options); changing it here never changes the option |

What a training makes applies to that workflow, that agent, and that model only.

### Models

*Who shows the work, who judges, who adjusts.* One folded line, **Reference, judge, adjuster**, opens to three model fields:

| Field | What the model does |
|---|---|
| **Reference** | Does the agent's work on every problem, twice, in the agent's place, when the [reference library](#measured-once) holds no reference of that problem for the workflow as it is. Its output is what the model under training is measured against. Choose a strong model. When every problem's reference is in the library, it is not called and need not be chosen |
| **Judge** | Says, for each run of the model under training, how much of the reference's work its output has and what it has beyond it |
| **Adjuster** | Reads the runs, their traces and the model's reasoning, and changes the agent |

A new set-up takes these three from your newest training. Which models you choose is yours; they are recorded on the training's sheet.

You choose no effort for them: the reference, the judge and the adjuster each run with reasoning on where their model reasons, at the model's own level where it takes levels (never off), with thinking on where it only turns thinking on and off, and with no effort where it does not reason. What a model takes is what LittleWhale knows of it, or what you declared in its [model settings](providers-and-models.md#reasoning). The effort is fixed when you press **Train** and kept on the sheet. The model under training runs at the effort chosen for the agent.

### Problems

*The problems, and which are kept aside.* Choose a **Problem set**: LittleWhale's, or one of yours (see [Making a problem set](#making-a-problem-set)). The set's kind of work shows under it. Each problem is a row: click it to read its text, and set its side with **Train**, **Aside**, or **Out**:

| Side | What it means |
|---|---|
| **Train** | The agent is trained on it: the adjuster reads its runs |
| **Aside** | Kept aside: the adjuster never sees it. It is what shows whether a change helps beyond the problems trained on, and it decides which version is kept |
| **Out** | Not used |

The sides start as the set says; changing them here changes this training only. A line under the rows counts them, such as `1 trained on · 1 kept aside`.

### Parameters

*How long, and how sure.* **Simple** shows the first seven; **Advanced** adds the last two.

| Parameter | Starts at | What it is |
|---|---|---|
| **Name** | the set's name | The training's name |
| **Rounds** | 5 | At most this many changes, each measured |
| **Runs of each problem per round** | 3 | How many times the model under training does each problem to measure one version |
| **Certainty wanted** | 50% | How sure a gain must be before it counts, from 50% to 99%: higher asks for a gain further out of the noise |
| **Rounds without gain that stop it** | 2 | The training ends after this many rounds in a row that keep nothing |
| **Questions answered in a run** | 3 | How many questions of one run get the person's answer. A question past them ends the run on that question |
| **The person's answer** | `I cannot answer your questions now. Decide each of them yourself, from what you were asked and what you found, and go on with the work.` | Given when an agent asks the person something, as your own answer would be (see [When the agent asks the person](#when-the-agent-asks-the-person)). Empty: nobody answers, and a question ends the run, which is a legitimate end, not a fault |
| **Calls at once on the provider of the model under training** | 1 | How many calls go at the same time to the provider that serves the model under training: its runs, and those of every other role whose model that provider serves too. A model served on one machine answers one call well at a time |
| **Calls at once on each other provider** | 4 | How many calls go at the same time to each other provider: the reference's runs and lists of matters, and the judge's judgements, when their models are served elsewhere. A hosted provider serves several requests at once; four keeps the reference's runs of two problems going together while staying well under what a key is commonly allowed |

None of the numbers has a limit of its own: more rounds and more runs cost more calls, which the preview counts. The person's answer holds at most 4000 characters.

Calls that do not depend on each other and go to different providers do not wait for each other. The reference's runs of every problem go at once, each problem's matters are listed as soon as its two runs are done, and each run is judged as soon as it has run, while the model under training runs version 0 meanwhile. Each provider is asked for no more calls at once than its number above; a role whose model is on the provider of the model under training shares that provider's number, so a model served on your machine is never asked for more than you set.

### Configuration

*Save, duplicate, reset.* **Save** keeps the set-up (once saved, closing its window keeps what changed), **Duplicate** makes a copy in Agent training, and **Reset to defaults** puts the parameters and the sides back as they started.

## The preview and the one button

The **Training preview** sums up the set-up: a pill (**Not ready** or **Ready**), `<agent> for <model>` (or what is still pending), and the rows **Workflow**, **Problems**, **Rounds**, **Runs**, **At once** (such as `at most 1 call on Lab box (the model under training), at most 4 on each other provider (the reference, the judge, the adjuster)`), **Reference** (`· twice`), **Judge**, **Adjuster**, **Certainty**, **Questions** (`answered, at most 3 in a run; past them, a question ends the run`, or `not answered: a question ends the run`), **Starts from**, and **Calls**, the most calls the training can make of each kind, less what it will take instead (see [Measured once](#measured-once)). **Reference** says `from the reference library` when every problem's reference is taken from it. Under the rows, one line per problem says where its reference comes from, before you press Train:

- `A 3D building: LittleWhale's reference, made by <model> on 2026-12-15 10:41.`, or `your reference`, from your own library;
- `A 3D building: measured now by <model>:` and why: `the reference library has no reference of this workflow for this problem`, `the workflow's texts changed since its reference in the library was made`, `the problem changed since its reference in the library was made`, or `you chose to measure it again`.

When it can take something, **Measure the reference and the start again** shows under the lines, not ticked; tick it to take nothing. **Starts from** says `the agent as it is`, or the name of the training in use for that workflow, agent and model, whose result the new one starts from. Two warnings may show: `A gain cannot be told from the case learnt: keep a problem aside.` when no problem is aside, and `With one run per problem the noise cannot be measured.` when runs is 1.

Under them is one button. It says **Train** when nothing is missing; otherwise it is disabled and names the first thing missing, and pointing at it lists them all, in this order:

1. **Choose a workflow**
2. **Choose the agent to train**
3. **Choose the model to train**
4. **Choose the reference model**: asked for only when Train would measure some problem's reference
5. **Choose the judge model**
6. **Choose the adjuster model**
7. **Choose a problem set**
8. **Repair the problem set**: the set does not read; pointing at the button gives the first problem found
9. **Choose a problem to train on**: no problem is on the **Train** side
10. **This set does not reach this agent**: the set's problems arrive on a board where no team running this workflow takes them; pointing at the button says which board, column and type
11. **Start <provider>**: a chosen model's provider is offline

## When you press Train

The set-up is saved and frozen: from then on its cards are read-only, and the problem set and the agent's place are copied into the training as they are, so changing them later does not change the training. Then:

1. **The reference works.** Each problem's reference is taken from the [reference library](#measured-once) when it holds one for the workflow as it is; otherwise the reference model does the problem, twice, with the workflow as it is. A run of a problem is a run of the whole workflow: the problem arrives where the workflow starts (its user's first message, the harness it starts at, or the board, as a ticket or a moment of the board), each node's answer follows its arrows as in a run of yours, and the run's output is what the workflow gives back, with the files and tickets any node made. It ends when no node works or the turn comes back to a user; a question to the person is answered by your set-up, or ends the run ([When the agent asks the person](#when-the-agent-asks-the-person)). On a board the run is what the board would do with its ticket ([A run on a board](#a-run-on-a-board)). From its two outputs it lists, once per problem, the parts of the work a person would check: the problem's **matters**. What it measured goes to your reference library, in place of the one there was for that workflow and problem.
2. **The start is measured.** Your model does every problem several times with the agent as it is (reasoning on where the model reasons, as LittleWhale knows it or as you declared it in the model's [settings](providers-and-models.md#reasoning)), or as the training it starts from left it, and the judge judges each run twice. How far the reference's two runs are apart, how much the judge changes its mind, and how much one run differs from the next are the **noise**. A difference smaller than the noise does not count as a gain.
3. **Rounds.** In each round the adjuster reads what the problems trained on gave, makes one change to the agent and says why, and the change is measured on every problem. A change that does better on the problems kept aside, beyond the noise, is measured again on more runs; when it still does better, it becomes the best version. Every round starts from the best version.
4. **The end.** The training stops after the rounds set, after the rounds without gain set, or when you press **Stop** (it stops once the calls under way have ended, and starts no other; a run on a board ends after its team's call under way). Then a **closing measure** runs the start and the best version again on fresh runs of the problems kept aside: only if the gain holds there does the training apply. A Stop pressed before it does not cut it: it runs whole, and **Stop** shows again while it runs. Pressed during it, Stop ends it the same way, after the calls under way; a closing measure cut short has measured nothing, so the training finishes with nothing in use, and its sheet says `Finished: stopped during the closing measure, so nothing applies.`

While it trains, the preview becomes the live panel: what is being done now and by whom, the charts, the rounds newest first, and **Stop**. A provider that goes away while a run works is waited for without limit, and the run goes on when it is back: one whose address cannot be reached, and one that answers it is not serving now, as a model server on your machine does while it restarts (shutting down, loading its model, no model loaded). Such an answer is never counted as a run of the version under training. A training that cannot go on (a provider refuses a key, a quota is spent, a role does not answer) stops with the reason on its sheet; **Continue** resumes it where it was, every step left unfinished at once included. A training under way when the server stops goes on when it starts again.

The live line names every call under way. One call reads `Round 3 · A 3D building · run 2 of 3 · the model under training`, and a run on a board names the call of its team it is on: `Round 3 · A 3D building · run 2 of 3 · the team's call 4 · the model under training`; the judge reads `Round 0 · A 3D building · run 2 of 3 · the judge`, or `· the reference's run 1 of 2 · the judge` when it judges a reference run; the reference's lists read `Round 0 · A 3D building · the reference listing the matters`; the adjuster `Round 1 · the adjuster`, and the judge reading its change `Round 1 · the judge reading the change`; while it copies what it takes, `Round 0 · taking what was measured before`. Several calls at once read one clause per role, naming the one problem and run or counting them: `Round 0 · the reference on 2 runs at once · the judge on A 3D building, run 2 of 3`.

### A run on a board

When the problems arrive on a board, each run has a scratch copy of that board, with its settings. A problem that is a ticket is created there by you, and the team the board's rules give it takes it. A problem that is a moment of the board is done there first, act by act, as the board would have done it: the tickets created, taken and handed over, the commits made in the places the board gives, the merges done by git; then the team is called on the first call the board offers it ([Making a problem set](#making-a-problem-set)). Either way the team is called with the board's own message, in a new conversation. Each call ends as the board ends one: the call is recorded on the ticket, the team's conversation is kept with what it handed over, and a call that ended without a verdict counts a try. Then the board's own queue says what comes next, and the team is called again for as long as the board offers it the run's ticket:

- **The team gave its verdict** (it advanced the ticket, say): the board hands it on, and the run ends.
- **It asked the person**: see [When the agent asks the person](#when-the-agent-asks-the-person).
- **It ended without a verdict** (its lead used its steps, say): the ticket goes back where it was taken from, and the team takes it again in a fresh call, told by the board what its earlier calls on the ticket left. With the board's **Tries of a ticket without a verdict** empty, its default, the ticket is tried again without limit, while you watch the live line; with a number, the run ends once the ticket is tried past it, the board saying on the ticket that it was tried too often ([Boards](boards.md)).
- **Its call ended in an error** (its lead stopped after malformed calls in a row, say, or the provider refused a request as malformed): as on a board, this is a failure of the team for a while, and no try is counted. The run waits as the board would, a minute after the first error in a row, twice as long after each next one, fifteen minutes at most, and then the team takes the ticket again, told by the board what its earlier calls left. It goes on so until the team gives a verdict or the board offers it the ticket no more; a call without an error starts the wait from a minute again. The board's **Tries of a ticket without a verdict** is not used up by errors. A failure of the provider itself (a key refused, a quota spent) is not the team's: it stops the training, as it does anywhere else.
- **It filed tickets its ticket waits for**: the ticket waits for them, no try is counted, and the run ends. The training runs one team: work the board offers other teams is not run, and neither is other work of the same team that a moment left open, such as a second review in To do.
- **You press Stop**: the run ends after the team's call under way, or at once while it waits after an error, in every part of the training, the closing measure included.

The run's output says how many calls the team was given, how many of them ended in an error, and how the run ended, such as `The team was called 2 times on T-1. The run ended on the team's verdict.` or `The team was called 3 times on T-1. 2 of the calls ended in an error: the board counts no attempt for one, waits, and calls the team again. The run ended on the team's verdict.`; its numbers say the same. Every call is measured: the files of all of them, their tool failures (a call cut short by an error among them), and the record the judge and the adjuster read.

### When the agent asks the person

Asking whoever made a task is a legitimate end of an agent's work, in a training as in your own use: the agent ends there, and the run is a run, not an error. In a training the person is played by your set-up: **The person's answer** comes by the same way and with the same words a person's answer would, and the work goes on as it would with you.

- **On a board**, a team asks the ticket's creator with its questions. When the creator is the person, the same ticket is assigned to the person and put in **Feedback**, and the team's call ends there, as a finished call: no try is counted and it is not called again on its own. The board keeps the team's conversation with the ticket. The training then answers as you would: your answer is the note the ticket is reopened with, the ticket goes back where it was asked from, and the team is called again on the conversation it asked in, with the board's own message, such as `Your questions on T-1 were answered by the person: it came back to you.`, followed by your answer.
- **In a workflow not on a board**, an agent that asks you a question in the run gets your answer there, as if you had typed it.
- Each run gets the answer for at most **Questions answered in a run** questions. Past them, and always when the answer is empty, the run ends on the question: on a board, the ticket waits in Feedback, assigned to the person, as it would wait for you. The run is measured on what it did up to then.

A request for approval is not a question: it is answered as on a board, a delete in the run's own folder allowed and any other refused. A question a team puts in its run on a board, rather than on its ticket, is closed unanswered, as a board closes it.

The run's output keeps each question and its answer (on a board, as notes on the ticket), and its numbers say how many questions were answered and whether it ended on one. The adjuster is told how the person is played in the training, which runs ended on a question, and that asking is a legitimate end, not a fault to train away.

### Measured once

A training measures its agent against a yardstick: each problem's matters, and the reference's two runs they were listed from. The yardstick is kept in the **reference library**, one reference per workflow and problem, so that it stays the same from one training to the next: a training today and one next month, of this model or another, are measured against the same matters, and the reference model is not called again.

For each problem, Train looks for the reference in this order:

1. **Measure the reference and the start again** ticked: the reference model measures it now, and it replaces your reference for that workflow and problem.
2. **Your reference**, in your library, when it was made on the workflow as it is now and on the same problem.
3. **LittleWhale's reference**, which comes with LittleWhale ([references](../references/README.md)), on the same conditions.
4. Otherwise the reference model measures it now, and it goes to your library.

"The workflow as it is now" means what a model reads and may do in it: its nodes and arrows, its harnesses' swarms, services and MCP servers, the options set per agent (on an agent, or on a harness for all its agents), its swarms, its agents and the text of every prompt they use. A change to any of them, a prompt's text say, measures the reference again by itself. The options a harness sets for itself (how the engine paces and guards a run) do not count: a new engine option keeps the reference and its matters. "The same problem" means its text, its starting files, how it arrives, and for a moment of a board what happened on the board, the files of its commits included. Which reference model your set-up names does not count either: a reference records who made it, and is taken whoever that was.

The rest of round 0 is taken from an earlier training of yours, problem by problem, only when the problem's reference is taken from the library:

| What is taken | When the earlier training had |
|---|---|
| Version 0's runs of a problem, as many as the runs set (the missing ones are run) | the same workflow and agent, the same place as a whole (its harnesses' own options included), the same problem, the same matters for it as the reference taken, the same model to train at the same effort, starting from the same training, the same **The person's answer** and **Questions answered in a run**, and its step 2 ended |
| Their judgements | besides that, the same judge model, run at the same effort; otherwise the runs are judged again |
| The judgements of the reference's runs | the same judge model, run at the same effort, and the same reference runs |

For each problem the runs come from one earlier training: the one that spares the most calls, the newest of those. What is taken is copied into the new training, so its sheet stands alone (its cost counts only what it ran), and the sheet says where each part came from. Nothing is taken from a step an earlier training left unfinished.

Measuring again is your choice, and it has a cost: the reference model's calls, and a new yardstick. Its matters are listed anew, so the nearness of trainings measured before no longer compares with those measured after, even for the same agent on the same model. Your library keeps only the newest reference of each workflow and problem.

## Reading the sheet

A training that has ended shows its **Training sheet**: the set-up as it was on the left, and on the right:

- **Where it stands**: `Finished: in use for this model.`, `Finished: no gain, nothing applies.`, `Finished: replaced by a newer training of this agent for this model.`, `Finished: made on an earlier form of this place, so it no longer applies.`, `Finished: stopped during the closing measure, so nothing applies.`, or why it stopped.
- **Where each problem's reference came from**, one line each: `A 3D building: LittleWhale's reference, made by <model> on 2026-12-15 10:41.`, `your reference`, or `measured by <model>:` and why; then **what it took** from earlier trainings, one line each, such as `Taken from 3D SPA creation, measured 2026-12-14 10:02: 3 runs of version 0 of 3d-building.` ([Measured once](#measured-once)).
- **The closing measure**, such as `nearness 0.66 against 0.48 at the start, band 0.05: the gain held on fresh runs of the problems kept aside (1)`, with the set's kind under it and the sentence that the measure says nothing about other kinds of work.
- **The noise**: how often the reference agrees with itself, how often the judge changed its classes when asked twice, and how much one run's nearness moves by chance.
- **Nearness to the reference, by round**: a chart with a line for the problems trained on, one for those kept aside, the reference's own line above them, and the band of noise around the best version. **Nearness** goes from 0 to 1: how much of the reference's work an output has, lowered by what it does beyond it. A line for the problems trained on that climbs while the line for those kept aside stays flat is the case learnt, not a better agent.
- **Tool failures of a run, by round**: a chart of the second objective. A failure is a call that failed, or a turn that a run of broken calls, a full context, or a refused request ended. A call that succeeded is never a failure, however many times it is made.
- **The rounds**, newest first: each round's change with its reason, what it expected, what it wanted beyond its levers, its marks on each side, whether it was kept, any flag the checks raised, and **The change** as a diff.
- **What the adjuster wanted beyond its levers**: every change it judged necessary that nothing it may edit could make, round by round. It is where the training tells you what it would need.
- **The kept version, as a change from the start**: everything the training changed, as a diff.
- **Cost** by role (a model without a price says `unpriced`), and the approvals refused and questions closed because nobody was there to answer them.
- **The questions to the person**, such as `Questions to the person: 4 answered with the set-up's answer; 2 runs ended on a question, a legitimate end of a run.`

Its buttons: **Train again** (a new training with the same set-up, which starts from this one's result when it is in use), **Duplicate**, and **Delete**.

## When a training applies

A finished training whose gain held applies from the next run of its workflow in which its agent runs on its model: the run is launched on the nodes and arrows the training left, each node opens on the harness, swarms and agents it left, and the run's journal says so, such as `Architect runs as trained for <model> (training "3D SPA creation").` With any other model, the workflow runs as saved. The workflow, its harnesses, swarms and agents are never changed: the training is applied to the run alone.

Only one training applies to a workflow, an agent and a model: the newest finished one whose gain held. A training stops applying when:

- a newer training of the same agent for the same model takes its place;
- the agent's place changes: the workflow's nodes or arrows, its harnesses, swarms or agents, or the text of a prompt they use, or LittleWhale changes how a run of the place goes (as when a run on a board came to call its team again after a call without a verdict). Its line then says `made on an earlier form of this place`; train it again;
- it is deleted, or its workflow is.

A trained version that no longer works with the place (a tool it gives is gone, say) is not applied, and the run's journal says why with a warning; the workflow runs as saved.

## The marks

A small **dumbbell** says what is trained:

- **In the text's colour**, on an agent's tile in **Agents** and under its name in its window: `Trained in <workflow> for <model>, <model>`, each model a link to its training. On a workflow's tile in **Workflows**: `Agents trained for <model>`.
- **In yellow**, beside the model a workflow is about to run on when no training of it is in use for that model: in the [run window](runs.md#launching-a-run), in the workflow's [Options](workflows.md#options), and beside each team in a board's [models form](boards.md#before-the-first-start). Its title says `<workflow> has not been trained for <model>. It runs, untrained.` and which agents are trained for it. It blocks nothing: click it for **Train it for <model>**, which opens a new set-up with that workflow and that model. When the workflow is trained for the model, the same place shows the dumbbell in the text's colour.

## A workflow's trainings

A workflow's [Options](workflows.md#options) list its trainings under **Trainings**, one line each:

```
Architect for <model> · reference <model> · judge <model> · adjuster <model> · 4 rounds · nearness 0.66 kept aside (reference 0.95) · in use
```

The last part is one of `in use`, `no gain`, `stopped in the closing measure`, `made on an earlier form of this place`, `replaced by a newer training`, `training`, `stopped`, or `not started`. Click a line to open its sheet. **Train an agent of this workflow** opens a new set-up with the workflow and its model chosen. Deleting a workflow deletes your trainings of it, and asks first when it has some; it is refused while one of them is training.

## Making a problem set

A problem set is a folder: a `set.json` that names the set, says the kind of work its problems share and how they arrive at the agent, and lists them with their sides; and one folder per problem, with its text and the files the work starts from. Make yours in `~/.littlewhale/problem-sets/<folder>/` by copying the repository's `problem-sets/base/`: [problem-sets/README.md](../problem-sets/README.md) gives the structure and the steps. Keep at least one problem aside, of the same kind and size as those trained on. A set appears in **Problems** at once; one that does not read shows the first problem found, and cannot be chosen until it is repaired.

A problem that arrives on a board is a ticket, created by you in the set's column, or a **moment of the board**: what happened on the board before the team is called, listed in the problem's `before.json` as the board's own acts (a story created, a task taken, a note, a hand-over, a merge), with the files of each commit the teams made beside it; a note that names a commit by its hash names, in the run, the commit the run made for it. A commit a team made as a merge says which branch it merged in, and the run makes it as a merge of that branch, so that the board's later merges of it go through as they did. This is how a team that works on what others made is trained: the Peer reviewer on a change handed over, a ticket's creator on its ticket back in Resolved, QA on a story whose tasks are merged, the Merger on two branches git could not join. A run does each act on its scratch board as the board would have done it, and calls the team on the first call the board then offers it; a moment the board's rules refuse, or after which the board calls no team of the workflow, is refused in the training window with the reason. A moment lists the start of every call: a team's take of a ticket, or the board's call of a ticket's creator on its ticket back with it, before which the board brings the ticket's work up to date. A team the moment leaves in the middle of a call stays as it was left: the run never goes on with it, and the list ends before the call the team is trained on. The call starts a new conversation, since a moment holds none. The moment is part of the problem: a reference made with it is not taken for another. [problem-sets/README.md](../problem-sets/README.md#a-moment-of-a-board) gives each kind of entry, with a complete example.

On a board, a run's team works where the board would put it. A team that reads the project, such as the Architect, works in the project's directory. A team that builds, such as the Developer team, works in a worktree on its ticket's own branch, cut from its story's branch, and is told to commit there, with the author and trailer lines a board gives; since a training sets no git identity of yours, the author is LittleWhale, with no trailer. As on a board, its verdict to advance is refused while the worktree holds work not committed. A peer reviewer works in the worktree of the change it reviews, a creator checking its ticket where the ticket's work is checked out, a merger in a folder with the receiving branch checked out. What a run made in any such folder is what changed there from the head it started on, committed or not: the run's files are those, and its output lists apart what it left uncommitted. A team that works in the project's directory leaves what changed in it.

## 3D SPA creation

LittleWhale's predefined training, in the **LittleWhale** folder. It trains the **Architect** of the [Software development board](boards.md), in its place in the Architect team's workflow, on a story in Refinement: a single page that draws a 3D building to walk through, with a small 3D house of the same kind kept aside ([its problem set](../problem-sets/littlewhale/3d-spa-creation/README.md)). Its runs answer the person's questions with the default answer, up to 3 a run. It comes with no model chosen: it opens read-only but for its four models; choose them and press **Train**, and it becomes your own training. LittleWhale's reference library holds the reference of both its problems, so it calls no reference model unless you measure again, and its yardstick is the same for every training of it.

## 3D SPA development

LittleWhale's predefined training of the next team, in the **LittleWhale** folder. It trains the **Developer**, the lead of the Software development board's Developer team, in its place in that team's workflow, on one development ticket in To do: a ticket the Architect's reference left for the 3D building, to step a person by the keys held, with one it left for the small 3D house, to look with the mouse and move with the keys, kept aside ([its problem set](../problem-sets/littlewhale/3d-spa-development/README.md)). Each problem is a moment of the board: you created the story, the Architect took it, wrote on it the design note its reference wrote, created the ticket under it and advanced it; then the board calls the Developer team on the ticket. Each starts in a new project, which holds only the rules the board gives a project with none; the team works in a worktree on the ticket's branch and commits there. Its settings are those of 3D SPA creation, and it comes with no model chosen. LittleWhale's reference library holds no reference for it yet, so its first training measures one with the reference model you choose.

## How the method works

### The measure

For each problem, the reference model lists the matters of its two outputs. A matter both outputs have weighs 1; a matter only one has weighs half, since there the reference disagrees with itself. The judge reads the output under test and, for each matter, says whether it has it whole, in part, or not at all, and how many more times than once; then it lists what the output has beyond the matters (not needed, wrong, or another good way of doing a matter). Where the output has tickets or files, a matter counts only where they carry it: the answer's text is not evidence of work. The judge gives no number. The training computes **nearness** as the share of the matters covered, divided by one plus what the output has that is not needed or wrong, or repeated, so that doing more than asked lowers it as doing less does.

### The noise and the band

Round 0 judges every run twice, so the judge's own changes of mind are counted, and runs each problem several times, so the spread of one run's mark is known; every later round adds its runs to that estimate. Two marks differ only when the difference is larger than the **band**: the spread scaled by how many runs each mark stands on and by the certainty you set. With one run per problem the spread cannot be measured and the band is 0.

### Which version is better

Nearness first: a version is better when its nearness is higher by more than the band. When the two are within the band, fewer tool failures decide, by more than their own band, as long as nearness stays within one band of the last version that won on nearness, so that wins on failures cannot add up to a loss of nearness. The problems kept aside decide whenever there are some; without them the problems trained on decide, and a gain cannot be told from the case learnt.

A version that wins is measured again on as many more runs before it becomes the best, since a win on a few noisy runs is often luck. The closing measure then compares the best with the start on fresh runs, and the training applies only when the best is still better there.

### What the adjuster may change

The whole workflow the agent works in is in the adjuster's hands, every part of it alike: its nodes and arrows, each harness, swarm and agent, the agent trained among them. Only what the workflow receives and what it gives back stay as they are: its start, and its ends (users with no arrow out).

The adjuster works in a folder of its own: the place as it is (`place/workflow.md` first: where the workflow starts and ends, which node and folder hold the agent trained, and each node with the folders of its harness, swarms and agents; every tool the workflow's agents are offered, each in `place/tools/<tool id>.md` with the description and parameters each agent's model reads in a run of the version being improved: the tool library's text with what the engine fills in from the harness put in (such as the agents `subagent` may launch), an agent's own text from its `tool-texts.json` over it, a board's own tools when the problems arrive on one, an agent's tool aliases; what only a run can know, such as the reasoning levels a provider reports, is said there instead, and a tool an agent is given but not offered is listed with why; every option of a harness), the problems trained on with their matters and the reference's outputs and traces (a reference taken from the library keeps the trace of its first run only, and the second says so), and each round's runs with their judgements (each matter's text beside its class, and the judge's remark), failures and traces, each node's part of a trace under its name, the model's reasoning included, and what each run asked the person. `place/agent.md` says how the person is played in the training and that a run that ended on a question ended rightly. It edits the version: the workflow as a folder of files, each one lever, listed for it in its own README:

- `workflow.json`: the nodes and arrows. A node can be added (between two, say), removed, or split in two, and the arrows rewired; every node must be reached by arrows from the start;
- one folder per harness: its name, its swarms, and every option for all its agents;
- one folder per swarm: its agents, which of them start with the node, their access to the swarm's memories, which may be launched, how many at once and in all;
- one folder per agent, the same files for each, whether the agent was there or is new: its whole prompt, as a text of its own (the prompt library is never changed); its name, what callers read about it, the tools it is given, its reasoning effort and sampling, and its own values of the options set per agent; each tool's description and its parameters' descriptions as this agent reads them, reminders of its own at chosen moments, rules that clean what its model writes, and tools made to the model's measure that run one of its tools under another name (the harness features **Tool texts**, **Reminders**, **Output sanitizer**, and **Tool aliases**: [Harnesses](harnesses.md)).

A folder added adds a harness, a swarm or an agent; a folder deleted takes it out. A part whose files are left as they were runs as saved. The version applies only when the workflow runs the trained agent on the trained model; with another model the workflow runs as saved.

It keeps one conversation for the whole training: after each round it is called again with a note of what the round gave, which the round's `summary.md` in its folder repeats: whether its change was kept and why (it did better beyond the noise and held on more runs, it did better only at first, or it did not do better), the nearness and tool failures on the problems trained on beside the best version's before the round, and the same numbers for the problems kept aside, with how many there are and nothing else about them. When the two sides disagree it says so in one sentence: a change that helped the problems it could see and not those it could not is the sign of a change that fits the case rather than the work. When a change was not kept, the adjuster reads in its runs whether the model did what the change asked: a change the model did not follow was not measured, so it makes it again in a form the model follows; a change the model followed and that did no better sends it to another cause. A change it judges necessary that no file can make, it writes down as what it wanted, and the sheet shows it.

### Changes stay general

A change may name the agent's job in its place, never the set's kind of work, one problem, or its answer: what is kept applies to all the agent's work with that model. This is held in four ways:

- the problems kept aside never reach the adjuster, only their numbers after each round, and the version kept is the one that does best on them;
- every change is checked before it is measured: a word of the problems or of the set's kind that neither the place's own texts nor LittleWhale's prompts, tools and guide use, or six words in a row copied from a problem or a reference's output, sends the change back with its words quoted;
- the judge model also reads every change beside the problems, and a change it finds naming one sends it back the same way;
- every change is checked as LittleWhale checks a saved workflow, harness, swarm and agent, and every harness node is checked as the engine opens it; a change that does not validate, or that moves the start, takes out an end, or leaves a node no arrow reaches, goes back to the adjuster with the reason.

### Where a training is kept

Each of your trainings is a folder in `~/.littlewhale/trainings/<id>/`: its sheet (`training.json`), the problem set and the workflow as they were when Train was pressed, the reference's runs as it used them, every version, one line per round (`rounds.jsonl`), every run with its output, trace (every node's part), the messages between its nodes (`run.json`) and judgements, those taken from an earlier training included, and the closing measure. Your reference library is `~/.littlewhale/references/<workflow id>/<problem set>/<problem>/`: for each, the matters, the first run whole (output, files, trace, numbers, tool failures), the second for the measure (no trace), and who made it and when, with nothing of your machine in it (no path of yours, no provider, no cost) and no text from outside (what a web tool fetched or found is replaced by a note of what was asked and how much came back), so that it can be shared as it is. A reset deletes them with the rest of the home folder ([Data and settings on disk](data.md)).
