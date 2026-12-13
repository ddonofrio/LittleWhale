# Kanban boards

A Kanban board is a set of columns with cards on them, worked by teams of agents. You put a story on the board, a card that says what you want, and teams take it from column to column: one decides whether it is worth doing, one designs it and breaks it into tasks, others build each task test-first, review it, test it as a person would, and document it, and the work is merged into your repository once you approve it. Each team is a [workflow](workflows.md); each card is a **ticket**.

Use a board when the work is larger than one conversation and you want it done the way a software team does it: in steps that each leave a record, by agents that each have one job, with your approval before anything lands in your code. Use a workflow from [Runs](runs.md) when you want to talk to the agents or watch one run.

- **Columns are states.** Where a ticket stands says what happens to it next.
- **Teams take tickets by column and type.** A story in Backlog wakes the Viability team, a development task in To do the Developer team, and so on. A team is woken for one ticket, does its part, gives its verdict, and leaves.
- **One team at work at a time.** A board calls one team, waits for its run to end, then calls the next, oldest ticket first, and always what finishes work before what starts it: a review or a merge before a new task, and an issue filed against work already done before other new work.
- **Teams talk only through tickets.** A team that needs to know something asks on the ticket, and the ticket goes back to whoever created it.
- **Everything is a branch of your repository.** Each ticket with work has its own branch and its own folder, and nothing reaches your checked-out branch until the story is approved.

## The Kanban view

Open **My Little Whale** → **Kanban**, in the **Build** group of the sidebar ([Desktop](desktop.md#the-sidebar)). The view works like the other [collection views](desktop.md#collection-views): **Add Board** first, then the **LittleWhale** folder of predefined boards, then your own. Under each board's name is its summary: how many tickets it has in each column, and **Paused** or **Not started** (`3 tickets: Backlog 2, To do 1 · Paused`). The view asks again every ten seconds while it is shown.

A click opens the board's window. A right click offers **Open**, **Settings**, **Duplicate**, and, on a board of your own, **Delete**, which asks first and deletes the board, its tickets, and their history. A board with a team at work cannot be deleted: stop its run first, or wait for it to end.

The two predefined boards:

| Board | What it is |
|---|---|
| **Software development** | You play the product manager: you create the stories, and you approve each one when its tasks are done. It has no directory: you choose the repository it works in |
| **Self-Improvement** | The same board with one more team, the **Product manager**, which reads LittleWhale's code and what similar projects offer, and creates the stories itself. It works in LittleWhale's own source folder. [Self-Improvement](self-improvement.md) describes it |

A predefined board's columns and teams are read-only; its settings (directory, human in the loop, limits, and each team's workflow) are yours to change. **Duplicate** makes a board of your own, named "<name> (copy)", with the same settings and no tickets; a board of your own can also be renamed and have its columns renamed. **Add Board** opens a new board's settings with the default columns and teams, which include the Product manager: a new board creates its own stories once it is started (see [Settings](#settings)).

## Before the first start

A board does nothing until you start it. Before that, it needs three things, and it may run a setup command.

**Models for its teams.** The predefined teams' agents have no model of their own. The first time you open a board whose teams lack one, its window asks for them before it shows the board: when more than one workflow lacks a model, **Model for every team** comes first, to give all of them the same model at once, and then one **Model** field per workflow, naming the teams that run it, for a team you want on another model. Each choice is kept as that workflow's [Model option](workflows.md#options), so it is shared by every board that uses the workflow and can be changed later in **Workflows**. The board shows once no team lacks a model. The teams run long, unattended turns that call tools: choose a model that calls tools well.

**A directory.** In the board's **Settings**, **Directory** is the repository the board works in, typed or chosen with **Browse…**. The board works in that folder, as a workflow works in its environment's folder; it makes no copy.

- **A folder with your code** must be a git repository with a branch checked out. That branch is the board's base: every story's branch is cut from it, and every approved story is merged into it.
- **An empty folder**, or one that does not exist yet, is made a repository on the branch `main`.
- **A folder with files that is not a git repository** is refused, as is a folder inside another repository or one whose HEAD is detached; the board's status line says why, and the board pauses.
- **A project with no rules of its own** (no `AGENTS.md` or `CLAUDE.md` in its last commit) is given two files the first time the board works there: `AGENTS.md`, the rules every agent reads, and `DEVELOPMENT.md`, how a change is made. They are general (one change per task, the test first, documentation kept true, what a commit says) and are committed as the board's first commit, `Add the project's working rules`, by LittleWhale. `AGENTS.md` leaves the project's test commands to be filled in; the first team that learns them fills them in. A project that has rules keeps its own, and the board writes nothing.

**Its teams' workflows.** Each team runs the workflow named for it under **Teams** in the settings. The predefined boards name the predefined teams; change one only to run a team of your own.

**The setup command.** A board may have a command it runs once in each new work folder of a ticket, before a team works there, such as one that installs the project's dependencies: **Setup command** in its settings, under **Directory**. The Self-Improvement board runs `npm run setup`, which needs [pnpm](https://pnpm.io) and the network, and can take minutes; the Software development board runs nothing. The command runs with a shell, in the work folder, outside the sandbox, for at most fifteen minutes; it is not run again in a folder where it succeeded, and runs again in one where you changed it. It must change no file git lists: what it makes (an installed `node_modules`, say) belongs in the project's `.gitignore`, or the command fails and the folder is not used. While it runs, the status line says `Setting up the work folder of T-4…`; its output is written to the server's log, in the terminal where LittleWhale runs. When it fails, the ticket is [blocked](#failures) and the reason names the command, its exit code, and its last lines.

Then click **Start** in the board's window.

## The board's window

At the top is the board's bar: the status line, **New ticket**, **Start** (then **Pause** or **Resume**), and **Settings**. Under it are the columns, side by side, scrolling sideways, Feedback and Cancelled last and apart.

### The columns

| Column | A ticket here |
|---|---|
| **Backlog** | A story that was just created. The Viability team takes it |
| **Refinement** | A story Viability accepted. The Architect designs it and breaks it into tasks |
| **To do** | A task ready to be worked on, or waiting for the tickets it depends on. Its type says which team takes it |
| **In progress** | A team has it. A story waits here while its tasks are worked on, and a development task while its peer review runs. A ticket enters this column when the board calls a team on it, never by hand |
| **Resolved** | The work is done and waits for its creator's review: the team that created the ticket, or you for a story of yours |
| **User review** | A story a team created and approved, waiting for you to approve or reject it. Used when the human is in the loop |
| **Done** | Approved by its creator (or by you). Its branch is merged into its parent's: at once when git can fast-forward it, otherwise by the Merger |
| **Merged** | Its work is in its parent's branch, or, for a story, in your repository's checked-out branch. Closed |
| **Feedback** | Turned down or asked about, with a note saying why. It goes to its creator, who reopens it, answers it, or cancels it |
| **Cancelled** | Closed without being done |

### The cards

A card shows the ticket's id (`T-4`), its type, its title, and who has it: **Nobody**, **You**, or a team. **Waits for you** marks a ticket of yours that is open and assigned to you. A click opens the [ticket's window](#a-ticket).

You may drag a card to another column; the board refuses what its rules do not allow (no card is moved into In progress by hand, and a story in User review only takes your decision), and the sentence that says why shows at the top of that column for fifteen seconds. The **⋯** button on every card opens the same choices as a menu, for touch and keyboard: **Open**, then the actions and moves the board allows you on that ticket.

### The status line

The status line says what the board is doing:

| It says | Meaning |
|---|---|
| `Not started: no team is called until you start the board.` | **Start** has never been clicked |
| `Running: Developer on T-4.` | A team is at work on a ticket; **Open the run** opens its run, where you can watch it, and stop it |
| `Setting up the work folder of T-4…` | The board runs its [setup command](#before-the-first-start) in that ticket's new work folder |
| `Waiting: …` with `Tries again at …` | The last call failed for a reason outside the work, such as a provider that is down, a key without credit, or a team's run that paused after three errors in a row; the sentence gives the error. The board tries again by itself after a minute, then after twice as long each time, up to fifteen minutes, for as long as it takes |
| `Paused: no team is called until you resume it.` | You paused it, or a problem paused it. A run in progress when you paused goes on to its end |
| `Nothing can run now: the place of each call could not be made.` | Every ticket a team could take is **blocked**: the board could not make its place (a git lock, a branch held by another folder, git not answering in time) or its [setup command](#before-the-first-start) failed. A line under it per ticket, `T-4 waits: …`, gives the reason. The board tries again at every change and every thirty seconds. When only some tickets are blocked, the board works on the others, and the same lines show under the line of what it does |
| `Nothing can run now.` | No team can take any open ticket. A line under it per ticket says what it waits for: `T-4 waits for the person in Resolved.`, `T-6 waits for T-4 and T-5.` (tickets it depends on, not merged yet), `T-1 waits for the tickets under it: T-4 and T-5.`, `T-9 waits in To do: no team takes docs tickets there.`, or `T-4 was tried 3 times without a verdict. Reopen it or cancel it.` |
| `Nothing to do now.` | No open ticket waits for anything, and no team is due to be called |
| A problem | Something the board cannot get past by itself, such as `The board has no directory to work in. Choose one in its settings.`, a directory that cannot be used, a team with no workflow, a team whose workflow could not be launched, or `T-4 waits to be merged: …` (see [Failures](#failures)). A problem that stops the board also pauses it: put it right, then **Resume** |

**Start** starts the board; after that the button reads **Pause** or **Resume**. Pausing calls no new team; it does not stop a run in progress. **New ticket** asks for a **Title** and a **Description (Markdown)** and creates a story in Backlog. **Settings** opens the board's [settings](#settings).

## A ticket

A ticket's window shows, at the top, its id, type, and column (`T-4 · development · In progress`), its title, and **With** the team or person that has it (or **Assigned to nobody**), with **Waits for you** when it is yours to act on. Under that are the buttons of what you may do now, then:

- **Description**: what the ticket asks, in Markdown. A task the Architect wrote says what to do, what not to touch, and how it is known to be done.
- **Parent**, **Children**, **Depends on**, **Needed by**: the tickets it is linked to, each opening its own window. A story is the parent of its tasks; a task's review, merge, and the issues filed against it are its children. A ticket is not taken until every ticket it depends on is done and merged.
- **Notes**, oldest first, each with its kind, who wrote it, and when: **Note**, **Approval**, **Rejection**, **Drift** (a team did something other than what was asked, and says what and why), **Question**, **Answer**, **Reopened** (the note a ticket was reopened with), and **Board** (the board's own, such as a merge it could not do). A drift and a question stand out.
- **Calls**: each time a team was called on the ticket, with the team, **Fresh** (a new conversation) or **Resumed** (the conversation it had when it last handed the ticket over), the tokens it read and wrote, its cost when the provider's prices are known, and when. A click opens that call's run, read-only once it has ended.

The types are **story**, **development**, **issue** (a fault QA, design, or security found), **review** (a peer review), **qa**, **design**, **security**, **docs**, and **merge**.

### What you do on a ticket

| To | Do |
|---|---|
| Ask for something | **New ticket** in the board's bar: a story in Backlog |
| Answer a team's question | The ticket is in Feedback, **With You**, and its last notes hold the question. **Reopen** it and write the answer in the note it asks for: the ticket goes back to the column it was asked from, to the team that asked, which is resumed on the conversation it had and reads your answer |
| Approve a story | In Resolved (a story of yours) or User review (a team's): **Approve**. It goes to Done and is merged into your repository |
| Turn down a story | In User review: **Reject**, with a note that says why. It goes to Feedback, to the team that created it. In Resolved, a story of yours: **Reopen** with a note, which sends it back to Refinement, where the Architect reads the note and creates the tasks that are missing, or **Cancel** |
| Drop a ticket | **Cancel**, which asks first. It goes to Cancelled with every open ticket under it |
| Leave a remark | **Add a note**, on any ticket, open or closed |

In User review a story takes only **Approve**, **Reject**, and **Add a note**. Elsewhere the board lets you do more, as anyone may at a real board: **Advance**, **Send to Feedback**, **Return to** a column, and **Move to…** a column. These change what the teams do next, since a ticket's column decides which team takes it; use them to put right a ticket that is stuck, not to do a team's part.

## How a story goes through the board

You write a story, *Add a dark mode*, and click **Start**.

**Viability** takes it from Backlog. Its lead has a helper look at what the project already has and another search how others do it, searches the board for a closed ticket that asked the same, and weighs four questions in order: does it make sense for this project, is it already there, how is it done elsewhere, is it worth its effort. It writes its answers on the story and advances it to Refinement, or rejects it to you in Feedback with the reason; **Reopen** it with a note that answers the reason to have Viability look again, or **Cancel** it.

**The Architect** takes it from Refinement. With its helpers it maps what exists, writes the design as a note on the story, and creates the tasks under it in To do (a story that would need more than eight development tasks is rejected to you with how to split it): the development tasks, each small enough for one turn of the Developer; the QA tasks, each depending on the development it checks; a design task when a person will see the result; a security task when the story touches input from outside, secrets, or permissions; and a documentation task for what a user will read. The story waits in In progress.

**The Developer** takes each development task in turn, in a folder of its own on the task's branch, cut from the story's. Its Coder writes the failing test first, then the smallest change that passes it, runs the tests, and commits. The task advances, and a **review** ticket appears under it.

**The Peer reviewer** reads the task's change as a pull request, and nothing of how it was made, runs the tests, and checks that it does what the task asks, that its test fails without it, that it changes nothing else, and that it keeps the project's rules. It approves, and the task goes to Resolved for the Architect; or it rejects with each thing to put right, and the task goes back to To do for the Developer, who is resumed on its own conversation.

**The Architect** reviews each task that comes back: a helper runs the project's tests in the task's folder and checks each point of the task. Approved, the task goes to Done and its branch is merged into the story's. Not, it is reopened with what is missing.

**QA** takes a QA task once the development it checks is merged. Its Test Writer meets the feature as a person would: a page in a real browser (the Chrome or Chromium of this computer), opened by its file, clicked and typed in step by step. That browser serves the files of the team's folder as a web server would, so a page that works there can still fail for you when you open its file with a double click: the Architect's design says how the page is opened, and when it is opened from the file system, QA, the Designer, and the Architect's check read the page's source for what a browser refuses in a page opened from a file (a script of type module, an `import`, a `fetch` of a file beside it), and file each one as a fault. Each fault of the product becomes an **issue** for the Developer, and the QA task now depends on it; QA goes on, files any other fault, writes on its task what it checked, and finishes it. A QA task finished while its issues are open goes back to To do, with a note from the board naming them, and waits. Each issue is fixed, peer reviewed, approved by QA as the team that filed it, and merged into the story's branch; then the QA task comes back to QA, which is told that the issues it filed are fixed and checks again what failed. **Design** checks what a person sees against the design note, and **Security** checks the change for what its ticket names and that code taken from others keeps its licence; each files issues the same way. **Documentation** reads what was really built and writes the README, the guide, and the log entry the project keeps.

**The Merger** is called only when git cannot fast-forward a branch into the one it goes into: it merges, resolves each conflict by reading both sides and the tickets, runs the tests, and commits.

When every task under the story is done, the story goes to Resolved, **With You**: its branch, `kanban/T-1-add-a-dark-mode`, holds the whole work. Look at it with git, try it, and **Approve** it, and the board merges it into your checked-out branch; or **Reopen** it with what is missing.

| Team | Takes | What it does | What it never does |
|---|---|---|---|
| **Viability** | A story in Backlog | Decides whether it is worth doing; advances it to Refinement or rejects it | Design it, plan it, or change the project |
| **Architect** | A story in Refinement; its own tasks when they come back | Designs the story, creates its tasks with their dependencies, reviews each task and approves or reopens it | Write code, or read the project itself: its helpers do |
| **Developer** | A development task or an issue in To do | Has it built test-first and committed on its branch | Change an existing test so that its own passes; switch branches |
| **Peer reviewer** | A review ticket in To do | Reviews the task's change, runs the tests, approves or sends it back | Change a file |
| **QA** | A QA task in To do | Checks the feature end to end as a person would, files an issue for each fault | Fix the product; write a unit test; install a browser or a package |
| **Designer** | A design task in To do | Checks what a person sees against the design note, files issues | Change the project |
| **Security** | A security task in To do | Reviews the change for what the ticket names and for licences, files issues | Change the project |
| **Technical writer** | A docs task in To do | Writes what a user reads, from what was really built, and commits it | Change code, tests, or configuration |
| **Merger** | A merge ticket in To do | Merges a branch git could not fast-forward, resolves conflicts, runs the tests, commits | Take one side of a conflict without reading both; switch, reset, or push a branch |
| **Product manager** (Self-Improvement only) | Nothing: it is woken when it has no story of its own open | Finds what to improve, creates one to three related stories, and reviews each when it is resolved | Tell another team how to do its part |

Each team is a lead and its helpers. The lead reads the ticket and decides; to find anything out it asks a helper, so that its own conversation stays short. Each team keeps a logbook, its swarm's memory on this board, read by every agent of the team before its first step. The teams' agents, swarms, harnesses, and workflows are in the **LittleWhale** → **Kanban** folder of each view, and their prompts in the [prompt library](libraries.md#prompts) under **LittleWhale** → **agents** → **Kanban**.

## Human in the loop

**Human in the loop**, on by default, is a setting of the board. It concerns stories a team created and approved, that is, the Product manager's on the Self-Improvement board:

- **On**: a story its creator approved goes to **User review**, assigned to you, and waits there. **Approve** sends it to Done, and it is merged into the board's directory. **Reject** asks for a note and sends it to Feedback, to the team that created it, which cancels it or reopens it with your note answered. The team that created it is done with it once it is in User review.
- **Stories waiting for you, at most** (5 by default): while that many stories wait in User review, the Product manager is not woken for a new batch. It does not hold the work already on the board.
- **Off**: the team that created a story approves it, and it is merged into the directory with nobody's review; the Product manager is then woken again for the next batch. **The board does not stop by itself: it creates, builds, and merges, and spends tokens, for as long as it runs.** Pause it to hold it.

On the Software development board you create the stories, so you approve each one in Resolved, with the switch on or off.

## Settings

**Settings**, in the board's bar or its right-click menu in Kanban:

| Field | Default | What it changes |
|---|---|---|
| **Name** (a board of your own) | | The board's name |
| **Directory** | Empty for Software development; LittleWhale's source folder for Self-Improvement | The repository the board works in (see [Before the first start](#before-the-first-start)) |
| **Setup command** | None for Software development; `npm run setup` for Self-Improvement | Run once in each work folder the board makes for a ticket, before the first team works there (see [Before the first start](#before-the-first-start)). Empty: nothing is run |
| **Human in the loop: a story its creator approved waits in User review for you to approve or reject** | On | See [Human in the loop](#human-in-the-loop) |
| **Stories waiting for you, at most** | 5 | From 1 to 100. Available while the human is in the loop |
| **Tries of a ticket without a verdict** | Empty: no limit | From 0 to 10. A call that ends without its team's verdict is tried again; past this many, the ticket goes to Feedback, to its creator (or to you when its creator was reviewing it), with a note from the board. It also stops waking the Product manager after this many calls in a row that created nothing |
| **Teams** | The predefined team of each | The workflow each team runs. A note under them names the teams that work when they have nothing open: once the board is started and has its directory, they create stories by themselves, and every call costs tokens |
| **Columns** (a board of your own) | The default names | Each column's name; its role, what the board knows it as, is fixed |

**Confirm** (**Create** for a new board) checks the board and says what is wrong before saving. A predefined board shows its columns and teams read-only, with **Duplicate**.

## What a board writes, and where

In the **directory**, your repository:

- **Branches** named `kanban/<ticket>-<title>`, such as `kanban/T-4-add-the-theme-switch`: a story's, cut from your checked-out branch when its first task is taken, and each task's, cut from its story's. They stay after their merge, so you can read them; a cancelled ticket's branch is deleted.
- **Commits** on those branches. Their author is whoever had the idea: you (your git identity, `user.name` and `user.email`) for a story you created, with `Co-authored-by: LittleWhale <agent@littlewhale.invalid>`, or LittleWhale alone for a story the Product manager created. The committer is LittleWhale.
- **A ticket's branch brought up to date.** Before a team works in a ticket's folder (taking it, or taking it again, or reviewing it as its creator), the board brings the ticket's branch up to date with the branch it was cut from, so that the team works on everything merged there since: it moves the branch forward when it has no commit of its own, and otherwise merges that branch into it with a merge commit by LittleWhale, `Merge <branch> into <ticket's branch>`. A merge that does not go cleanly is taken back whole, and a folder holding uncommitted changes or a git operation left half way is left as it is; the team is told in one line which it was.
- **Merges**: an approved story is merged into the branch the directory has checked out, in its working tree, as you would merge it. When git can fast-forward, the board does it itself; otherwise the Merger merges and commits there.
- **The rules files**, `AGENTS.md` and `DEVELOPMENT.md`, as its first commit, only in a project that has none.
- `.littlewhale/` is listed in the repository's `.git/info/exclude`, so the engine's working folder is never committed.

It never pushes, rewrites history, or touches your other branches; it never commits your uncommitted changes, and never merges over them. The teams that only read (Viability, Architect, Product manager) work in the directory itself with its git folder read-only; every team that writes works in a folder of its own.

In **LittleWhale's home folder** (`~/.littlewhale`, [Data and settings on disk](data.md)):

| Path | Holds |
|---|---|
| `boards.json` | Your boards |
| `board-options.json` | Your settings of the predefined boards |
| `boards/<board>/state.json`, `tickets/`, `events.jsonl` | The tickets, their text, notes, and calls, and every event, for the history |
| `boards/<board>/pump.json` | What the board is doing: the run in progress, a wait, a held merge |
| `boards/<board>/work/<ticket>/` | Each ticket's work folder: a git worktree of your repository on the ticket's branch, removed when the ticket is merged or cancelled, when the board is deleted, and when LittleWhale is reset. What a team left there uncommitted is discarded, never committed, and a note from the board names it |
| `boards/<board>/runs/` | The runs of its teams once they have ended, with what each cost |
| `logs/` | The logs of its teams' runs, in the log group **Board <name>** ([Schedules and logs](schedules-and-logs.md#logs)) |

A board's runs are quiet: they have no desktop icon, are not listed in Runs, and open from their ticket's **Calls** or from **Open the run**.

What a team writes on the board (a ticket's title and description, a note, a question) is kept with its paths made relative to the project's root: a path in the directory, or in a ticket's work folder, such as `/Users/you/project/js/main.js`, is kept as `js/main.js`, and the folder itself as "the project's root". A team reads the board from its own folder, and a work folder is gone once its ticket is merged.

## Failures

- **Every failed call is tried again.** A call that ends without its team's verdict counts as one try and is called again, without limit unless you set **Tries of a ticket without a verdict**. A team that filed an issue and ended without its verdict has made a try too: its ticket waits for the issue, as after its verdict, and once the issue is merged the team is called again and told that it is fixed. A team's run never waits for a person: nobody answers on a board, so the board answers for you at once. It allows a team to delete files in its own work folder, and refuses any other approval with a line telling the team to do it another way or to ask on the ticket; a question a team asks in its run is closed unanswered, and the team asks on the ticket instead. Each answer is kept with the run, which its ticket's **Calls** opens.
- **A failure outside the work** (a provider that is down, a key without credit, a run that paused after three errors in a row) counts no try: the status line says **Waiting** and why, and the board tries again by itself, after a minute, then up to every fifteen minutes. Put the cause right; nothing else is needed.
- **Blocked**: git could not make a ticket's folder or branch now, or the board's [setup command](#before-the-first-start) failed in it. The board works on other tickets meanwhile and tries again, running a failed setup command again too; when it lasts, read the reason it gives under the status line (a lock file left in `.git`, a branch checked out in another folder of yours, a setup command that cannot run) and put it right ([Troubleshooting](troubleshooting.md#a-boards-setup-command-fails)).
- **A held merge**: `T-4 waits to be merged: …` means your uncommitted changes in the directory touch files the merge would change. The board never merges over them: commit them or put them aside (`git stash`), and the merge is done at the next look, within a minute. The board does not pause for it.
- **A paused board**: a directory it cannot use, a team with no workflow, or a team whose workflow cannot be launched pauses the board with the sentence that says so. Put it right in **Settings**, then **Resume**.

## Limits

- Each board calls one team at a time. Two boards may each have a team at work at once.
- The teams commit from a git worktree under the OS sandbox's **Commits from a git worktree** option, which works on macOS only ([Harnesses](harnesses.md#safety)).
- QA and the Designer open pages by their file. A page served only by a server on this computer (a `localhost` address) is refused by their browser; they say so on the ticket.
