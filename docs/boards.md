# Kanban boards

A Kanban board is a set of columns with cards on them, worked by teams of agents. You put a story on the board, a card that says what you want, and teams take it from column to column: one weighs whether it is worth doing, one designs it and breaks it into tasks, others build each task test-first, review it, test it as a person would, and document it, and the work is merged into your repository once you approve it. Each team is a [workflow](workflows.md); each card is a **ticket**.

Use a board when the work is larger than one conversation and you want it done the way a software team does it: in steps that each leave a record, by agents that each have one job, with your approval before anything lands in your code. Use a workflow from [Runs](runs.md) when you want to talk to the agents or watch one run.

- **Columns are states.** Where a ticket stands says what happens to it next.
- **Teams take tickets by column and type.** A story in Backlog wakes the Viability team, a development task in To do the Developer team, and so on. A team is woken for one ticket, does its part, gives its verdict, and leaves.
- **Finish before starting.** A board calls its teams in the order of one rule: what finishes work goes before what starts it ([The order of the work](#the-order-of-the-work)). It calls as many teams at once as its **Teams at work at once** says, and never two calls that share a team, a ticket, or a folder.
- **Teams talk only through tickets.** Questions and results go to whoever created the ticket. A team that does not go on with a ticket asks its creator, who answers or cancels it; only a ticket's creator cancels it.
- **A team picks up where it left off.** When a ticket comes back to a team that created it or handed it over, the team is called on the conversation it had when it let the ticket go, with a line that says what came back.
- **Everything is a branch of your repository.** Each ticket with work has its own branch and its own folder, and nothing reaches your checked-out branch until the story is approved.

## The Kanban view

Open **My Little Whale** → **Kanban**, in the **Build** group of the sidebar ([Desktop](desktop.md#the-sidebar)). The view works like the other [collection views](desktop.md#collection-views): **Add Board** first, then the **LittleWhale** folder of predefined boards, then your own. Under each board's name is its summary: how many tickets it has in each column, and **Paused** or **Not started** (`3 tickets: Backlog 2, To do 1 · Paused`). The view asks again every ten seconds while it is shown.

A click opens the board's window. A right click offers **Open**, **Settings**, **Duplicate**, and, on a board of your own, **Delete**, which asks first and deletes the board, its tickets, and their history. A board with a team at work cannot be deleted: stop its runs first, or wait for them to end.

The two predefined boards:

| Board | What it is |
|---|---|
| **Software development** | You play the product manager: you create the stories, and you approve each one when its tasks are done. It has no directory: you choose the repository it works in |
| **Self-Improvement** | The same board with one more team, the **Product manager**, which reads LittleWhale's code and what similar projects offer, and creates the stories itself. It works in LittleWhale's own source folder. [Self-Improvement](self-improvement.md) describes it |

A predefined board's columns and teams are read-only; its settings (directory, human in the loop, limits, and each team's workflow) are yours to change. **Duplicate** makes a board of your own, named "<name> (copy)", with the same settings and no tickets; a board of your own can also be renamed and have its columns renamed. **Add Board** opens a new board's settings filled from the Software development board: its columns, ticket types, teams with their workflows, and settings, with no directory and no setup command; its **Models** section shows the models those workflows keep. A team's triggers, the ticket types, and the columns' roles and order are not in the form; they are part of the board's definition, which the [HTTP API](../web/README.md#boards) takes whole.

## Before the first start

A board does nothing until you start it. Before that, it needs [Git](https://git-scm.com) on the computer that runs LittleWhale, and three things of its own, and it may run a setup command. Without Git, a board says `The program git is not installed, or not on the PATH of LittleWhale's server. A board needs Git: install it from https://git-scm.com, then restart LittleWhale.`, in its settings when you give it a folder, and in its status line when it starts.

**Models for its teams.** The predefined teams' agents have no model of their own. The first time you open a board whose teams lack one, its window asks for them before it shows the board. Choose one **Model for every team** and click **Open the board**: that is all most boards need. Under it, each team whose workflow lacks a model is listed with a box, **Override the model**, unticked; tick it to show that team's own **Model** field and put the team on another model. Nothing is kept until you click **Open the board**: then every team you did not override gets the model for every team, and each one you did gets its own. A model is kept with its workflow, as its [Model option](workflows.md#options), and every board that uses the workflow uses it; change the models later in the board's **Settings**, under **Models**, or in **Workflows**. Beside each team, a small yellow dumbbell says when its workflow has no training in use for the model it will run on; it blocks nothing ([Agent training](agent-training.md#the-marks)). The teams run long, unattended turns that call tools: choose a model that calls tools well.

**A directory.** In the board's **Settings**, **Directory** is the repository the board works in, typed or chosen with **Browse…**. The board works in that folder, as a workflow works in its environment's folder; it makes no copy.

- **A folder with your code** must be a git repository with a branch checked out. That branch is the board's base: every story's branch is cut from it, and every approved story is merged into it.
- **An empty folder**, or one that does not exist yet, is made a repository on the branch `main`.
- **A folder with files that is not a git repository** is asked about. When you save the settings with such a folder, a dialog, **Make <folder> a git repository?**, says how many files it holds, lists the first ten names, and says what the board will do: make it a repository on the branch `main`, with a first commit of every file a `.gitignore` does not leave out, then add the working rules files it lacks (below); nothing is pushed anywhere. **Make it a repository** saves the settings and does it. **Leave it as it is** saves nothing, changes nothing, and the form says `Not a repository: choose another folder, or make it one.` A board that finds such a folder when it starts (a predefined board, or a folder that changed since) pauses, and its status line offers **Make it a repository…**, which asks the same question; on yes the board goes on.
- **A folder inside another repository**, or one whose HEAD is detached, is refused: the board's status line says why, and the board pauses.
- **A project with no rules of its own** (no `AGENTS.md` or `CLAUDE.md` in its last commit) is given two files the first time the board works there: `AGENTS.md`, the rules every agent reads, and `DEVELOPMENT.md`, how a change is made. They are general (one change per task, the test first, documentation kept true, what a commit says) and are committed by LittleWhale as `Add the project's working rules`: the board's first commit, or its second in a folder it has just made a repository. `AGENTS.md` leaves the project's test commands to be filled in; the first team that learns them fills them in. A project that has rules keeps its own, and the board writes nothing.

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
| **User review** | A story a team created and approved, waiting for you to approve it or send it back. Used when the human is in the loop |
| **Done** | Approved by its creator (or by you). Its branch is merged into its parent's: at once when git can fast-forward it, otherwise by the Merger |
| **Merged** | Its work is in its parent's branch, or, for a story, in your repository's checked-out branch. Closed |
| **Feedback** | Sent back to its creator with questions and an opinion, by a team that did not go on with it, or by you. Its creator answers each point and sends it back, or cancels it |
| **Cancelled** | Closed without being done |

### The cards

A card shows the ticket's id (`T-4`), its type, its title, and who has it: **Nobody**, **You**, or a team. **Waits for you** marks a ticket of yours that is open and assigned to you. A click opens the [ticket's window](#a-ticket).

You may drag a card to another column; the board refuses what its rules do not allow (no card is moved into In progress by hand, and a story in User review only takes your decision), and the sentence that says why shows at the top of that column for fifteen seconds. The **⋯** button on every card opens the same choices as a menu, for touch and keyboard: **Open**, then the actions and moves the board allows you on that ticket.

### The status line

The status line says what the board is doing:

| It says | Meaning |
|---|---|
| `Not started: no team is called until you start the board.` | **Start** has never been clicked |
| `Running: Developer on T-4 and QA on T-7.` | Teams at work, each on its ticket. One button per call, **Open Developer's run**, **Open QA's run**, opens that run, where you can watch it, and stop it |
| `Setting up the work folder of T-4…` | The board runs its [setup command](#before-the-first-start) in that ticket's new work folder. The setup holds one of the board's places for teams at work |
| `Waiting: …` with `Tries again at …` | Nothing runs, and a call failed for a reason outside the work, such as a provider that is down, a key without credit, or a team's run that paused after three errors in a row; the sentence gives the error. That team's tickets wait while the other teams go on; the board tries again by itself after a minute, then after twice as long each time, up to fifteen minutes, for as long as it takes |
| `Paused: no team is called until you resume it.` | You paused it, or a problem paused it. The runs in progress when you paused go on to their end, and the line names them |
| `Nothing can run now: the place of each call could not be made.` | Every ticket a team could take is **blocked**: the board could not make its place (a git lock, a branch held by another folder, git not answering in time) or its [setup command](#before-the-first-start) failed. A line under it per ticket, `T-4 waits: …`, gives the reason. The board tries again at every change and every thirty seconds. When only some tickets are blocked, the board works on the others, and the same lines show under the line of what it does |
| `Nothing can run now.` | No team can take any open ticket. A line under it per ticket says what it waits for: `T-4 waits for the person in Resolved.`, `T-6 waits for T-4 and T-5.` (tickets it depends on, not merged yet), `T-1 waits for the tickets under it: T-4 and T-5.`, `T-9 is the last of its story: it waits for T-4 and T-5.` (a documentation ticket), `T-6 waits while T-1 is in Feedback, with questions for its creator.`, `T-9 waits in To do: no team takes docs tickets there.`, or `T-4 was tried 3 times without a verdict. Move it or cancel it.` The same lines show under `Running: …` while the board has room for another team at work |
| `Nothing to do now.` | No open ticket waits for anything, and no team is due to be called |
| A problem | Something the board cannot get past by itself, such as `The board has no directory to work in. Choose one in its settings.`, a directory that cannot be used, Git missing, a folder with files that is not a repository (with **Make it a repository…**, see [Before the first start](#before-the-first-start)), a team with no workflow, a team whose workflow could not be launched, or `T-4 waits to be merged: …` (see [Failures](#failures)). A problem that stops the board also pauses it: put it right, then **Resume** |

**Start** starts the board; after that the button reads **Pause** or **Resume**. Pausing calls no new team; it does not stop the runs in progress. **New ticket** creates a story in Backlog, written as a user story in four parts: a **Title**, then **Story** (As <who>, I want <what>, so that <why>), **Builds** (which part of the story this ticket builds), **Not touched** (what is not to be touched), and **Accepted when** (what the user can do or see when it is done). Title, Story, and Accepted when are required. Say what you want, not how to build it: the teams decide that. **Settings** opens the board's [settings](#settings).

## A ticket

A ticket's window shows, at the top, its id, type, and column (`T-4 · development · In progress`), its title, and **With** the team or person that has it (or **Assigned to nobody**), with **Waits for you** when it is yours to act on. Under that are the buttons of what you may do now, then:

- **Description**: what the ticket asks, as a user story in four parts, each under its label: **Story**, the user story it serves (As <who>, I want <what>, so that <why>); **Builds**, which part of the story this ticket builds, or, for a ticket that checks work, which part it checks; **Not touched**; and **Accepted when**, what the user can do or see when it is done. How to build it is left out. A ticket a team created may add **Evidence**, what was seen that shows why (a command and its output, or how to see a fault). A ticket a team creates to check work (qa, design, security) ends with one fixed line: `What is validated is that the functionality works as a person uses it, not only that its parts are there.`; it carries no steps, since the team that checks decides them with what was built in front of it. Any other text is shown as Markdown.
- **Parent**, **Children**, **Depends on**, **Needed by**: the tickets it is linked to, each opening its own window. A story is the parent of its tasks; a task's review, merge, and the issues filed against it are its children. A ticket is not taken until every ticket it depends on is done and merged.
- **Notes**, oldest first, each with its kind, who wrote it, and when: **Note**, **Approval**, **Drift** (a team did something other than what was asked, and says what and why), **Questions** (the questions and the opinion a ticket was sent back to its creator with), **Answer**, **Reopened** (the note a ticket was reopened with), **Returned** (the note a ticket was returned to an earlier column with), and **Board** (the board's own, such as a merge it could not do, or that a ticket waits). A drift and questions stand out.
- **Calls**: each time a team was called on the ticket, with the team, **Fresh** (a new conversation) or **Resumed**, the tokens it read and wrote, its cost when the provider's prices are known, and when. A click opens that call's run, read-only once it has ended.

### The attention snapshot

A team that lets a ticket go keeps its place in it. When a call of a team creates a ticket, or hands one over (it advances it, sends it to its creator with questions, returns or reopens it, or ends with it waiting for issues the call filed), the board keeps that call's conversation with the ticket. Whenever the ticket comes back to that team, in either direction (a creator getting a result or a question, a worker getting an answer, a fix, or a review), the team is called on a copy of that conversation: **Resumed** in **Calls**. Its run opens on what it had found and why it let the ticket go, and its first message says, in one line, what came back, such as `Your questions on T-4 were answered by the person: it came back to you.` or `What T-3 waited for is in its branch now: T-5.`, then the notes written since. Its collaborators start anew. Each hand-over replaces the kept conversation, so a team is always resumed on its latest; a call that hands nothing over keeps nothing, and the next return resumes the last one that did. A peer reviewer's next round of the same task is resumed on its round before. When a kept conversation is gone, the team starts fresh and is told the ticket whole.

What comes back comes in a later call, never in the call that let the ticket go. So once a call has given its verdict or asked its questions, the team's use of tools ends with it: the team writes one line and its call ends, whether or not its model would have stopped by itself. If the ticket is taken from a team while it works, its next use of a board tool is refused with where the ticket is now and with whom, and its call ends the same way. A team cannot spend its call reading the board while it waits for an answer.

The types are **story**, **development**, **issue** (a fault QA, design, or security found), **review** (a peer review), **qa**, **design**, **security**, **docs**, and **merge**.

### What you do on a ticket

| To | Do |
|---|---|
| Ask for something | **New ticket** in the board's bar: a story in Backlog |
| Answer a team's questions | The ticket is in Feedback, **With You**, and its **Questions** note holds the team's questions and opinion. **Answer** it, answering each point in the note it asks for: the ticket goes back where it was, to the team that asked, which is resumed on the conversation it asked from and reads your answer. When the questions were not a team's, the button is **Reopen**, and its dialog names the column the ticket goes back to |
| Approve a story | In Resolved (a story of yours) or User review (a team's): **Approve**. It goes to Done and is merged into your repository |
| Send a story back | In User review: **Send back to <team>**, with your questions and your opinion. It goes to Feedback, to the team that created it, which answers each point and sends it to you again, or cancels it. In Resolved, a story of yours: **Reopen** with a note, which sends it back to Refinement, where the Architect reads the note and creates the tasks that are missing, or **Cancel** |
| Drop a ticket | **Cancel**, which asks first. It goes to Cancelled with every open ticket under it |
| Leave a remark | **Add a note**, on any ticket, open or closed |

In User review a story takes only **Approve**, **Send back to <team>**, and **Add a note**. Elsewhere the board lets you do more, as anyone may at a real board: **Advance**, **Send back to <creator>** (to Feedback, with your questions and your opinion), **Return to** a column, and **Move to…** a column. These change what the teams do next, since a ticket's column decides which team takes it; use them to put right a ticket that is stuck, not to do a team's part.

### Two keys

Between a ticket's creator and the team that works or reviews it, each holds one key. A team that does not go on with a ticket, because it should not be done as it is or because it needs its creator to decide something, sends it to its creator in Feedback with its questions and its opinion; it cancels nothing. The creator answers each point and sends it back, or cancels it: only a ticket's creator cancels it, and with it the open tickets under it. Neither side has the last word, and there is no limit of rounds: a ticket may go back and forth for as long as they disagree. A team that waits for the tasks under a story it broke down may ask that story's creator the same way. Your hand is above both keys: you may advance, send back, return, move, approve, or cancel any ticket.

## How a story goes through the board

You write a story, *Add a dark mode*, and click **Start**.

**Viability** takes it from Backlog. Its lead searches the board for a cancelled ticket that asked the same, and asks its three collaborators one question each: the Problem Checker tries whether the problem is one somebody has today, the Intent Checker reads whether the story would change a behaviour the project chose on purpose (a test that asserts it, a document that states it, the original of ported code), and the Value Checker says who would miss it, what it costs and risks, and how others do it. The lead writes the team's opinion on the story with what each saw, and advances it to Refinement, or sends it back to you in Feedback with its questions and its opinion; **Answer** each point to have Viability look again, on the conversation it asked from, or **Cancel** it.

**The Architect** takes it from Refinement. Its Project Reader says what the project has that the story touches and how a person opens or runs it; its Design Adviser, when a person will see or read the result, proposes what the person sees, its words, its states, and how the page is opened; its Security Adviser, when the story takes input from outside, handles a secret, or changes who may do what, says what must be guarded. The Architect writes the design as a note on the story, then creates the tasks under it in To do, each a user story in four parts (the story, what it builds, what it leaves untouched, and when it is accepted), with no word on how to build it: the development tasks its Development Planner cuts from the design, each one part a developer builds and tests at once; the QA tasks its QA Planner draws from them, each a behaviour a person meets, depending on the development it checks; a design task when a person will see the result; a security task when its Security Adviser says the story needs one; and a documentation task when the story needs a page that presents the whole of it. A story that would need more than eight development tasks is sent back to you with how the Architect would split it. The story waits in In progress.

**The Developer** takes each development task in turn, in a folder of its own on the task's branch, cut from the story's. Its Code Scout finds where the task's part goes, the tests beside it, the command that runs them, and the documentation that describes it; its Coder does each step: the failing test first, then the smallest change that passes it, every test, and a commit. The Developer hands the task over with a line for each point of its **Accepted when**, and a **review** ticket appears under it. When the code is not as the task says, or the task cannot be built without touching what it leaves untouched, the Developer asks the task's creator.

**The Peer reviewer** reads the task's change as a pull request, and nothing of how it was made, runs the tests, and checks it against each point of the task's **Accepted when**, its test, what the task leaves untouched, the documentation the change makes untrue, and the project's rules. It approves, and the task goes to Resolved for the Architect; or it asks, with each point and what would put it right, and the task goes back to To do for the Developer, who is resumed on its own conversation and answers each point: it puts it right, or says in a note why it stays as it is, and advances the task again. The next round's review ticket resumes the Peer reviewer on its round before, to check each point it made.

**The Architect** reviews each task that comes back: its Work Checker runs the project's tests in the task's folder, checks each point of the task's **Accepted when** (a point a person sees, in the page), and looks for assertions of earlier tests the work took out and for documentation it left untrue. Approved, the task goes to Done and its branch is merged into the story's. Not, it is reopened with what is missing, as the Work Checker saw it, and goes back to To do.

**QA** takes a QA task once the development it checks is merged. Its lead gives each point of the task's **Accepted when** to its Test Writer, one at a time. The Test Writer meets the feature as a person would: a page in a real browser (the Chrome or Chromium of this computer), opened by its file, where it decides the steps with the page in front of it and does them one by one, or a command it runs. It answers whether the point was met, and commits an end-to-end test only where the project already names a runner for them. That browser serves the files of the team's folder as a web server would, so a page that works there can still fail for you when you open its file with a double click: the design note says how the page is opened, and when it is opened from the file system, the Test Writer, the Designer, and the Work Checker read the page's source for what a browser refuses in a page opened from a file (a script of type module, an `import`, a `fetch` of a file beside it). Each line found is a fault of the product: the Test Writer answers its point not met, and QA files it as an issue; the Designer puts it in the issue it files; the Work Checker answers it as a point not met to the creator that asked it, which reopens the task. For each point the product fails, QA files an **issue** for the Developer, and the QA task now depends on it; when a point could not be checked with the tools at hand, QA asks the task's creator what was missing. Then it writes on its task what it checked and advances it. A QA task advanced while its issues are open goes back to To do, with a note from the board naming them, and waits; ending the call so counts no try. Each issue is fixed, peer reviewed, approved by QA as the team that filed it, and merged into the story's branch; then the QA task comes back to QA, on the conversation it filed the issues in, told `What T-3 waited for is in its branch now: T-5.`, and QA has only the points that failed checked again. **Design** checks, as a person meets it, that what was built shows what its task's **Accepted when** and the design note say, and **Security** checks what the story changed for what must hold (input from outside, secrets, permissions) and that code taken from others keeps its licence; each files, the same way, one issue that holds every fault it found, with its evidence, or asks the task's creator. **Documentation**, the last of the story, is taken once every other ticket under the story is finished; each change already put right the documentation it made untrue, so it writes what no single change owns: the page that presents the whole story, from what was really built.

**The Merger** is called only when git cannot fast-forward a branch into the one it goes into: it merges, resolves each conflict by reading both sides and the tickets, runs the tests, and commits.

When every task under the story is done, the story goes to Resolved, **With You**: its branch, `kanban/T-1-add-a-dark-mode`, holds the whole work. Look at it with git, try it, and **Approve** it, and the board merges it into your checked-out branch; or **Reopen** it with what is missing.

| Team | Takes | What it does | What it never does |
|---|---|---|---|
| **Viability** | A story in Backlog | Checks whether its problem is one somebody has, whether it goes against a behaviour chosen on purpose, and whether it is worth its cost and risk; advances it to Refinement or sends it back to its creator with questions and its opinion | Design it, plan it, or change the project |
| **Architect** | A story in Refinement; its own tasks when they come back | Designs the story, creates its tasks as user stories in four parts with their dependencies, reviews each task and approves or reopens it | Write code, or read the project itself: its collaborators do |
| **Developer** | A development task or an issue in To do | Has it built test-first and committed on its branch, with the documentation it makes untrue put right, and hands it over against each point of its Accepted when | Change an existing test so that its own passes |
| **Peer reviewer** | A review ticket in To do | Reviews the task's change, runs the tests, approves it or sends it back with each point and its opinion | Change a file |
| **QA** | A QA task in To do | Checks each point of its Accepted when as a person meets it, files an issue for each point the product fails | Fix the product; install a browser or a package |
| **Designer** | A design task in To do | Checks what a person sees against the task's Accepted when and the design note; files one issue holding every difference, or asks the task's creator | Change the project |
| **Security** | A security task in To do | Checks what the story changed for what the task and the design note say must hold, and for licences; files one issue holding every fault traced to a line, or asks the task's creator | Change the project |
| **Technical writer** | A docs task in To do | Last of its story, writes the page that presents the whole story, from what was really built, and commits it | Change code, tests, or configuration |
| **Merger** | A merge ticket in To do | Merges a branch git could not fast-forward, resolves conflicts, runs the tests, commits | Take one side of a conflict without reading both; reset or push a branch |
| **Product manager** (Self-Improvement only) | Nothing: it is woken when it has no story of its own open | Finds what to improve, creates one to three related stories, reviews each when it is resolved, and answers or cancels one sent back with questions | Tell another team how to do its part |

A team with collaborators is a lead and the collaborators it asks, each with one task and only the tools of that task. The lead coordinates and does not touch the work: it reads the ticket, asks the collaborator whose job it is for the one thing it needs, weighs what comes back, and gives the team's verdict; its own conversation stays short. The Peer reviewer, the Designer, Security, the Technical writer, and the Merger are teams of one, an agent with the tools of its task.

| Team | Lead | Its collaborators, each with its one task |
|---|---|---|
| **Viability** | Viability Lead | **Problem Checker**: tries once whether the problem the story names is one somebody has today. **Intent Checker**: reads whether the story would change a behaviour the project chose on purpose: a test that asserts it, a document that states it, or the original of ported code. **Value Checker**: says who would miss the story, what it would change and could break, and how other projects do it |
| **Architect** | Architect | **Project Reader**: answers one question about what the project has, by file and line. **Development Planner**: cuts the design into development tasks. **QA Planner**: turns those tasks' Accepted when into behaviours a person meets, grouped into QA tasks. **Design Adviser**: proposes what a person sees and reads, and how the page is opened. **Security Adviser**: says what must be guarded, place by place, and whether a security task is needed. **Work Checker**: checks a task's work where it was built |
| **Developer** | Developer | **Code Scout**: finds where a change goes, how the tests run, and which documentation describes it. **Coder**: does one step, test first, and commits it. **Work Checker**: checks the work of a ticket the Developer created |
| **QA** | QA Lead | **Test Writer**: finds out whether a person can do one point of Accepted when. **Work Checker**: checks a ticket's work where it was built |
| **Product manager** | Product Manager | **Junior Product Manager**: reads the project's README and finds what similar projects offer that it lacks. **Technical Product Manager**: finds bugs in the code by trying them, or checks the line it is given. **Work Checker**: checks a story that came back |

Documentation goes with the change: whoever changes the project puts right, in the same change, the documentation the change makes untrue, and whoever checks a change checks that too. A story's documentation task is only for the page that presents the whole of it.

Each team keeps a logbook, its swarm's memory on this board: the lead, or the agent of a team of one, writes in it what saves the team work next time, and every agent of the team hears it before its first step. The teams' agents, swarms, harnesses, and workflows are in the **LittleWhale** → **Kanban** folder of each view, and their prompts in the [prompt library](libraries.md#prompts) under **LittleWhale** → **agents** → **Kanban**; the Product manager's are under **Self-Improvement** instead ([Self-Improvement](self-improvement.md#making-it-yours)).

## The order of the work

A board finishes before it starts. Work that is half done holds a branch, a folder, and the attention of the team that left it, and grows stale while new work goes ahead of it; so whenever a team can be called, the board offers first what closes work and last what opens it. The order is a few rules over the tickets, the same for every board and every team:

1. **Work in flight**: a ticket that came back to a team that already handed it over once, such as a task back from its review, and a creator's decision on a ticket that came back to it.
2. **Work on what is built**: a merge, a ticket that checks work (review, qa, design, security), and an issue, which fixes it.
3. **New building**: a development task, a story to weigh or to design, and any other ticket.
4. Last, a team that works when it has nothing open, such as the Product manager.

Within each, the oldest story's tickets go first, then the ticket that arrived first. A ticket whose last call ended without a verdict goes behind all of these, so that a ticket that never gets one holds no other back. Some tickets are offered to nobody until something changes, and the status line says what each waits for: a ticket whose dependencies are not merged yet, a documentation ticket until every other ticket of its story is finished (it is the last of its story), every ticket under a story that waits in Feedback for its creator's answer, and a ticket tried past **Tries of a ticket without a verdict**.

The cards in a column stay in the order they arrived; the order in which the teams are called is the one above.

**Teams at work at once**, in the board's [settings](#settings), says how many calls the board runs at the same time. A free place takes the next ticket in that order that shares nothing with a call at work: never two calls of one team, two calls on one ticket, or two calls in one folder. The directory is one folder, so a reading team's call there (Viability, the Architect, the Product manager) and a merge into it are never at once.

## Human in the loop

**Human in the loop**, on by default, is a setting of the board. It concerns stories a team created and approved, that is, the Product manager's on the Self-Improvement board:

- **On**: a story its creator approved goes to **User review**, assigned to you, and waits there. **Approve** sends it to Done, and it is merged into the board's directory. **Send back to <team>** asks for your questions and your opinion and sends it to Feedback, to the team that created it, which answers each point and sends it to you again, or cancels it. The team that created it is done with it once it is in User review.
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
| **Teams at work at once** | 2 on the predefined boards, and on a new board, which starts from Software development | From 1 to 8: how many teams the board calls at the same time (see [The order of the work](#the-order-of-the-work)). A model served by this computer may answer each more slowly when two ask at once |
| **Human in the loop: a story its creator approved waits in User review for you to approve or send back** | On | See [Human in the loop](#human-in-the-loop) |
| **Stories waiting for you, at most** | 5 | From 1 to 100. Available while the human is in the loop |
| **Tries of a ticket without a verdict** | Empty: no limit | From 0 to 10. A call that ends without its team's verdict is tried again; past this many, the ticket stays where it is, offered to no team, and the status line says so: move it or cancel it. It also stops waking the Product manager after this many calls in a row that created nothing |
| **Teams** | The predefined team of each | The workflow each team runs. A note under them names the teams that work when they have nothing open: once the board is started and has its directory, they create stories by themselves, and every call costs tokens |
| **Models** | The model most of the teams' workflows keep | **Model for every team**, and under it each team (the teams that share a workflow together) with **Override the model**, ticked where that team's workflow keeps another model. It follows the workflows chosen under **Teams**, and what you chose stays when you change one. **Keep the models** keeps them at once, as with **Open the board** ([Before the first start](#before-the-first-start)); **Confirm** (**Create**) keeps them too, before it saves the board. A model is kept with its workflow, and every board that uses the workflow uses it. Shown when a team's workflow has agents without a model of their own |
| **Columns** (a board of your own) | The default names | Each column's name; its role, what the board knows it as, is fixed |

**Confirm** (**Create** for a new board) checks the board and says what is wrong before saving. A predefined board shows its columns and teams read-only, with **Duplicate**.

## What a board writes, and where

In the **directory**, your repository:

- **Branches** named `kanban/<ticket>-<title>`, such as `kanban/T-4-add-the-theme-switch`: a story's, cut from your checked-out branch when its first task is taken, and each task's, cut from its story's. They stay after their merge, so you can read them; a cancelled ticket's branch is deleted.
- **Commits** on those branches. Their author is whoever had the idea: you (your git identity, `user.name` and `user.email`) for a story you created, with `Co-authored-by: LittleWhale <agent@littlewhale.invalid>`, or LittleWhale alone for a story the Product manager created. The committer is LittleWhale.
- **A ticket's branch brought up to date.** Before a team works in a ticket's folder (taking it, or taking it again, or reviewing it as its creator), the board brings the ticket's branch up to date with the branch it was cut from, so that the team works on everything merged there since: it moves the branch forward when it has no commit of its own, and otherwise merges that branch into it with a merge commit by LittleWhale, `Merge <branch> into <ticket's branch>`. A merge that does not go cleanly is taken back whole, and a folder holding uncommitted changes or a git operation left half way is left as it is; the team is told in one line which it was, and a team that commits in that folder what to do: on a conflict, ask the ticket's creator; with changes not committed, have them finished and committed, so that the next call brings the folder up to date.
- **Merges**: an approved story is merged into the branch the directory has checked out, in its working tree, as you would merge it. When git can fast-forward, the board does it itself; otherwise the Merger merges and commits there.
- **The rules files**, `AGENTS.md` and `DEVELOPMENT.md`, as its first commit, only in a project that has none.
- `.littlewhale/` is listed in the repository's `.git/info/exclude`, so the engine's working folder is never committed. The folder also ignores itself wherever it is made ([Data and settings on disk](data.md#in-the-folder-agents-work-in)).

It never pushes, rewrites history, or touches your other branches; it never commits your uncommitted changes, and never merges over them. The teams that only read (Viability, Architect, Product manager) work in the directory itself with its git folder read-only; every team that writes works in a folder of its own.

In **LittleWhale's home folder** (`~/.littlewhale`, [Data and settings on disk](data.md)):

| Path | Holds |
|---|---|
| `boards.json` | Your boards |
| `board-options.json` | Your settings of the predefined boards |
| `boards/<board>/state.json`, `tickets/`, `events.jsonl` | The tickets, their text, notes, and calls, and every event, for the history |
| `boards/<board>/pump.json` | What the board is doing: the calls in progress, the waits, a held merge |
| `boards/<board>/work/<ticket>/` | Each ticket's work folder: a git worktree of your repository on the ticket's branch, removed when the ticket is merged or cancelled, when the board is deleted, and when LittleWhale is reset. What a team left there uncommitted is discarded, never committed, and a note from the board names it |
| `boards/<board>/runs/` | The runs of its teams once they have ended, with what each cost |
| `logs/` | The logs of its teams' runs, in the log group **Board <name>** ([Schedules and logs](schedules-and-logs.md#logs)) |

A board's runs are quiet: they have no desktop icon, are not listed in Runs, and open from their ticket's **Calls** or from the status line's **Open <team>'s run**.

What a team writes on the board (a ticket's title and description, a note, a question) is kept with its paths made relative to the project's root: a path in the directory, or in a ticket's work folder, such as `/Users/you/project/js/main.js`, is kept as `js/main.js`, and the folder itself as "the project's root". A team reads the board from its own folder, and a work folder is gone once its ticket is merged.

## Failures

- **Every failed call is tried again.** A call that ends without its team's verdict counts as one try and is called again, without limit unless you set **Tries of a ticket without a verdict**. A team that filed an issue and ended its call with its ticket waiting for it has made no try: it handed the ticket over, and once the issue is merged into the ticket's branch the team is called again, on the same conversation, and told that it is in. A team's run never waits for a person: nobody answers on a board, so the board answers for you at once. It allows a team to delete files in its own work folder, and refuses any other approval with a line telling the team to do it another way or to ask on the ticket; a question a team asks in its run is closed unanswered, and the team asks on the ticket instead. Each answer is kept with the run, which its ticket's **Calls** opens.
- **A failure outside the work** (a provider that is down, a key without credit, a run that paused after three errors in a row) counts no try: that team's tickets wait while the other teams go on, the status line says **Waiting** and why when nothing else runs, and the board tries that team again by itself, after a minute, then up to every fifteen minutes. Put the cause right; nothing else is needed.
- **Blocked**: git could not make a ticket's folder or branch now, or the board's [setup command](#before-the-first-start) failed in it. The board works on other tickets meanwhile and tries again, running a failed setup command again too; when it lasts, read the reason it gives under the status line (a lock file left in `.git`, a branch checked out in another folder of yours, a setup command that cannot run) and put it right ([Troubleshooting](troubleshooting.md#a-boards-setup-command-fails)).
- **A held merge**: `T-4 waits to be merged: …` means your uncommitted changes in the directory touch files the merge would change. The board never merges over them: commit them or put them aside (`git stash`), and the merge is done at the next look, within a minute. The board does not pause for it.
- **A paused board**: a directory it cannot use, Git missing, a team with no workflow, or a team whose workflow cannot be launched pauses the board with the sentence that says so. Put it right in **Settings**, then **Resume**. A folder with files that is not a repository pauses it too, with **Make it a repository…** in the status line ([Before the first start](#before-the-first-start)).

## Limits

- A board calls at most its **Teams at work at once** (from 1 to 8), never two calls of one team, on one ticket, or in one folder. Each board counts its own: two boards may each have teams at work at once.
- The teams commit from a git worktree under the OS sandbox's **Commits from a git worktree** option, which works on macOS only ([Harnesses](harnesses.md#safety)).
- QA and the Designer open pages by their file. A page served by a server the team itself started with a shell command in its folder opens too (on Linux, only while that command runs). Any other server on this computer (a `localhost` address) is refused by their browser, which tells them that a page of their folder opens by its path with no server, naming the path when the address has one. A page they cannot serve themselves, they report on the ticket.
