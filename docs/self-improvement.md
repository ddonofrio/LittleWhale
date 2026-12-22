# Self-Improvement

Self-Improvement is a Kanban board that improves LittleWhale itself. It is the predefined **Self-Improvement** board: the teams of the Software development board, plus a **Product manager** team that decides what to do next. The Product manager proposes a story; the teams design it, build it test-first, review it, test it, and document it, ticket by ticket; and the finished story waits for you to approve it before anything reaches your code. Everything that is true of any board is in [Kanban boards](boards.md); this page says what is particular to this one.

It **spends tokens for as long as it runs**: every call of a team is a turn of a model, and the board calls one team after another until you pause it. A story is many calls. Each call's tokens and cost are on its ticket, under **Calls**. Choose a model whose price you are comfortable leaving on.

## Before you start

- LittleWhale's source folder, the one the server runs from, must be a **git repository** with a branch checked out: the board works there, and that branch is where approved stories are merged. Run LittleWhale from a clone of its repository, not from a downloaded archive.
- `pnpm` must be installed: each folder the board makes for a ticket is set up with `npm run setup`, as your own checkout was ([README](../README.md#run-it)), so that the teams can run LittleWhale's tests there.
- You need an [online provider](providers-and-models.md) with a model that **calls tools** well. The teams run long, unattended turns.

## Starting it

1. Click the **Self-Improvement** icon on [Advanced View](desktop.md#the-desktops), or **Open the board** on the Self-Improvement card of My Little Whale's [Workspace](desktop.md#workspace). Both open the board's window.
2. The first time, the window asks for the teams' models, as any board does ([Before the first start](boards.md#before-the-first-start)): choose one **Model for every team**, tick **Override the model** under a team you want on another, and click **Open the board**.
3. Click **Start**.

Its directory is already set: LittleWhale's source folder. While the board is started and not paused, the desktop icon says **At work** under its name, also while it waits between its teams' calls.

## What happens then

1. **The Product manager proposes.** It is woken when it has no story of its own open. Its lead, the Product Manager, asks two collaborators, each with one task: the **Junior Product Manager** reads LittleWhale's README and finds what similar projects offer that LittleWhale lacks, each idea with its source; the **Technical Product Manager** tries functions of LittleWhale's code with the values a person or a model really sends them, and reports a bug only when it saw it go wrong, can name the line that causes it, and saw the harm a person meets; in code ported from another project, only when the original treats the value otherwise. The Product Manager drops what a ticket on the board already asked, open or closed, and keeps what shows that somebody has the problem, that the behavior was not chosen (for a bug, no test asserts it and no README states it; for an idea, the README does not mention it), and that a person gains something to do or see. It chooses one to three related fixes and features, and creates each as a user story in Backlog, in four parts: the story, what it builds, what it leaves untouched, and when it is accepted, each point something a check can run, with its evidence and whose idea it was. When nothing is worth doing, it creates nothing: most looks at the code find nothing, and that is a right answer.
2. **The teams build it**, ticket by ticket, exactly as on any board ([How a story goes through the board](boards.md#how-a-story-goes-through-the-board)): Viability, the Architect, the Developer, the Peer reviewer, QA, and the others.
3. **The Product manager checks it.** When every task is done, the story comes back to it. Its third collaborator, the **Work Checker** of the Kanban teams, runs LittleWhale's tests on the story's branch, checks each point of its "Accepted when", and looks for documentation the change made untrue; the Product manager approves it, or reopens it with what a person cannot do yet. A story that took an assertion out of a test that was there before is not approved, unless the story asked to change that very behavior, nor one that left documentation untrue; it is reopened with the file and line of each assertion taken out and of each untrue sentence. When a team sends a story back with questions, the Product manager answers each point, asking the collaborator whose job it is, and sends it back, or cancels it: only it cancels its stories.
4. **It waits for you in User review.** An approved story goes to **User review**, **With You**. At most five stories wait there; while five do, the Product manager proposes nothing new ([Human in the loop](boards.md#human-in-the-loop)).
5. **You decide.** Read the story's branch with git, and try it.
   - **Approve**: the story goes to Done and is merged into the branch your source folder has checked out, in its working tree. That is the code of the LittleWhale you are running: restart it to run what was merged. Your uncommitted changes are never merged over; a merge they would touch waits until you commit them or put them aside.
   - **Send back to Product manager**, with your questions and your opinion: the story goes to Feedback, to the Product manager, which answers each point and sends it back, or cancels it; when you said what does not work yet, it reopens the story with that as what a person must be able to do, and the teams take it again.

Then the Product manager, with nothing of its own open, proposes again.

## Stopping it

**Pause** in the board's window: no new team is called. A run in progress goes on to its end; to end it at once, **Open the run** from the status line and stop it there. **Resume** goes on from where the board stood. A failure outside the work, such as a provider that is down or a key without credit, makes the board wait and try again by itself ([Failures](boards.md#failures)).

When the Product manager finds nothing worth proposing, it is woken again, and every look costs tokens. Set **Tries of a ticket without a verdict** in the board's **Settings** to stop waking it after that many looks in a row that created nothing ([Settings](boards.md#settings)).

## Where its work is

| What | Where |
|---|---|
| Each story's and each task's branch | In your source folder's repository: `kanban/<ticket>-<title>`. They stay after their merge, so you can read them |
| What was merged | The branch your source folder has checked out |
| Each ticket's work folder | `~/.littlewhale/boards/<board>/work/<ticket>/`, a git worktree on the ticket's branch, removed once the ticket is merged or cancelled |
| The tickets, their notes, and their calls | `~/.littlewhale/boards/<board>/`, and the board's window |
| The teams' runs and logs | `~/.littlewhale/boards/<board>/runs/`, and the log group **Board Self-Improvement** |

The commits of a story the Product manager proposed are authored by LittleWhale (`LittleWhale <agent@littlewhale.invalid>`). [What a board writes, and where](boards.md#what-a-board-writes-and-where) has the rest.

An earlier version of Self-Improvement worked in a copy of the code, `~/.littlewhale/environments/littlewhale-self-improvement`. Nothing uses it now: delete it when you like.

## Making it yours

The Product manager team's agents (Product Manager, Junior Product Manager, and Technical Product Manager), swarm, harness, and workflow are in the **LittleWhale** → **Self-Improvement** folder of each view, and their prompts in the [prompt library](libraries.md#prompts) under **LittleWhale** → **agents** → **Self-Improvement**. Its Work Checker, like the other teams, is the Kanban boards'. **Duplicate** the board to make one of your own, and give a team a workflow of your own in its **Settings**: a larger model for the Product manager first, since judging what is worth doing is where a small model is weakest.

## Limits

- It improves LittleWhale's own code. For another project, use the Software development board, or duplicate this one and change its directory and the Product manager's prompts.
- Keep the human in the loop. While an earlier version of Self-Improvement was tuned on `qwen4-35b-a3b`, it published fifteen changes, and a strict review kept two, each trimmed: the others tested code no value can reach, repeated a test, fixed what nobody meets, or changed a behavior that was chosen. A small model builds a change well and judges its worth badly. Read each story as you would a newcomer's: check first that you can see the harm it describes, and look at what its tests touch.
