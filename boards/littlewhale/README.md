# Boards

The Kanban boards that come with LittleWhale, and the rules a project is given when it has none. The server reads each board here through `readBuiltins("boards")` ([`web/builtins.mjs`](../../web/builtins.mjs)) and lists it before the user's own, read-only and ready to duplicate; a board's settings, source, and the workflow of each team are the user's to change ([`web/boards-api.mjs`](../../web/boards-api.mjs)). A board's shape and rules are those of [`web/public/board.js`](../../web/public/board.js).

```
boards/littlewhale/
  software-development.json   the Software development board
  self-improvement.json       the Self-Improvement board
  rules/
    AGENTS.md                 the rules every agent reads, for a project that has none
    DEVELOPMENT.md            how a change is made there
```

## The two boards

Both have the ten columns of `DEFAULT_COLUMNS`, the ticket types of `TYPES`, the actors of `DEFAULT_ACTORS` with each team on its workflow, and the default settings: the human in the loop on, at most five stories waiting in User review, every run without a verdict tried again without limit.

- **Software development** (`software-development.json`): the person plays the product manager and creates stories in Backlog. It has no directory: the person chooses the one it works in.
- **Self-Improvement** (`self-improvement.json`): the same board, plus the actor `pm`, the Product team, woken when it has no ticket of its own open. Its directory is `<source>`, which stands for LittleWhale's own source, the repository the server runs from, as in the `pull-requests` feature's `upstream` option. A copy of the board keeps `<source>`; wherever a board's directory is used, for this board and for every copy, it is resolved with that feature's `resolvePlace` ([`settings.mjs`](../../engine/features/pull-requests/settings.mjs)), which the catalog test checks gives the server's own source folder; the boards API resolves it whenever a board is read. Its setup command is `npm run setup`, what a fresh checkout of LittleWhale needs before its tests can run ([README](../../README.md#run-it)), so that they can run in every work folder the board makes. It is the only Self-Improvement there is: the desktop's Self-Improvement icon opens it ([`web/public/self-improvement.js`](../../web/public/self-improvement.js)). Like every board, it does nothing until the person starts it.

## The teams

Each team is a workflow shaped User → the team's harness → End (a user with no arrow out), so that the board gives it one message and its run finishes. Its harness runs one swarm, whose first agent is the lead. The agents are in [`agents/littlewhale/kanban/`](../../agents/littlewhale/kanban) and, for the Product team, [`agents/littlewhale/self-improvement/`](../../agents/littlewhale/self-improvement); the swarms, harnesses, and workflows in the same folders of `swarms/`, `harnesses/`, and `workflows/`; the prompts in [`prompts/littlewhale/agents/kanban/`](../../prompts/littlewhale/agents/kanban) and `prompts/littlewhale/agents/self-improvement/`.

| Actor | Workflow | Lead (steps) | Helpers (steps): tools | Git |
|---|---|---|---|---|
| `viability` | Viability | Viability Lead (30) | Outside Researcher (20): web search, fetch; Project Reader (20): read, glob, grep | read-only |
| `architect` | Architect | Architect (60) | Project Reader (20); Development Planner (30), QA Planner (30), Security Adviser (20): read, glob, grep; Design Adviser (30): web search, fetch, read, glob, grep; Work Checker (30): read, glob, grep, bash, browser | read-only |
| `developer` | Developer | Developer (40) | Code Scout (20): read, glob, grep; Coder (100): read, glob, grep, edit, write, bash, todo list; Work Checker (30): read, glob, grep, bash, browser | commits |
| `reviewer` | Peer Review | Peer Reviewer (60): read, glob, grep, bash | | commits |
| `qa` | QA | QA Lead (40) | Test Writer (100): read, glob, grep, edit, write, bash, todo list, browser; Work Checker (30): read, glob, grep, bash, browser | commits |
| `designer` | Design Review | Design Reviewer (60): read, glob, grep, bash, browser | | commits |
| `security` | Security Review | Security Reviewer (60): read, glob, grep, bash | | commits |
| `writer` | Documentation | Technical Writer (80): read, glob, grep, edit, write, bash, todo list | | commits |
| `merger` | Merge | Merger (40): read, glob, grep, edit, write, bash, todo list | | commits |
| `pm` (Self-Improvement only) | Product | Product Manager (40) | Junior Product Manager (30): web search, fetch; Technical Product Manager (60): read, glob, grep, bash | read-only |

- **A lead with helpers** has the subagent tool, the todo list, and the memory tools, and no file or shell tool: to find anything out it asks a helper. Its prompt is its own file and the sections "Your board", "Your team's logbook", and "Asking a helper" of [`board-lead.md`](../../prompts/littlewhale/agents/kanban/board-lead.md). A **team of one** has its file and shell tools and the memory tools, and the first two of those sections. The server adds the board's five tools (`board_read`, `ticket_create`, `ticket_note`, `ticket_finish`, `ticket_ask`) to the lead of a board's run; no agent lists them.
- **A helper** has only the tools of its task (the table above), and no board tool. Its description for agents is what the lead reads when it chooses whom to ask.
- **The browser** is the engine's own ([browser tools](../../engine/tools/browser/README.md)): `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_drag`, `browser_press_key`, and `browser_evaluate`, and no screenshot (the models have no vision), for the Test Writer, the Design Reviewer, and the Work Checker, who meet a page as a person does. It runs outside the team's sandbox, in a Chrome or Chromium of the machine, and opens a file of the team's folder by its path; a file's page needs no rule of the browser policy, so the preset's are kept. Each of the three has `browser-agent-policy.browserFileScripts` at allow in every harness it is in, so `browser_evaluate` runs, with nobody to ask, in a page of its own folder: their prompts' section "What a snapshot cannot show" says to read text with the snapshot, to ask the page with a script what is not text (what a canvas shows, a colour, a size, a place), to ask twice with a wait for what must move, to write the value returned with the question asked, and to click a canvas only where the page said something is. A test that reads a page's text from a file does not pass a QA ticket; QA commits a test only where the project already has an end-to-end runner, whose command reaches the Test Writer from the `End-to-end tests` row of the rules' test table: the QA Planner answers it on an `E2E` line, the Architect ends each QA task's `Where` with it, and the QA Lead passes it on. The preset's `browser-agent-policy.browserLocalOrigins` is empty, so a page served only by a server on this computer (a `localhost` address) is refused: the prompts say to open a page by its file, and to answer `blocked` (the Test Writer) or `ticket_ask` (the Design Reviewer) with the address, which the person can add to `browserLocalOrigins` in the team's harness.
- **A creator's review** runs in the ticket's work. The creators whose other helpers cannot run anything or would write (Architect, Developer, QA Lead) have the **Work Checker**, which runs the project's tests and checks each point of `Done when` there, a point of a page in the browser, its git folder read-only in every team; it answers `none found` for the tests when the project names no test command yet (the rules' table still says to be filled in), and the creator then approves on the points alone; the Technical Product Manager does the same for the Product Manager; the Design and Security Reviewers, teams of one, run the tests themselves.
- **Scratch** goes under `$TMPDIR`, the work folder's `.littlewhale/tmp`, which the board keeps out of git's view, and the prompts of the agents that commit say to move what does not belong there with `mv`: it always works, whereas `rm` is in the shell-command-policy's `blockedCommands` and runs only because the board answers its approval itself, for a plain `rm` of named files in a work folder.
- **Paths** on the board, in the logbook, and in a brief are from the project's root, never absolute: every team works in its own copy of the project (a work folder, or the directory itself). "Your board" says so to every lead, and every helper that reads the project has a section "Where you work": the project is the folder it is in, it never looks for the project anywhere else, and of a path that starts outside its folder it keeps only the part after the project's folder name. A lead gives a helper no folder: the helper works in the lead's.
- **Issues** are filed first, one with every fault, depending on no ticket unless one that already exists must be merged first; then the team finishes with `advance` and its note, and the board makes the ticket wait for the issue. When the ticket comes back, the team checks again only what failed then. The board brings a work folder up to date with the branch it was cut from before each call, so no prompt merges that branch itself; when it could not because the folder conflicts with the team's commits, the lead asks the ticket's creator, and when the folder holds changes not committed (a lead resuming its own unfinished work), the lead finishes and commits them, and the next call brings the folder up to date.
- **The team's logbook** is its swarm's memory: the lead reads and writes it (`episodic: readwrite`), the helpers read it (`read`), and every agent hears it before its first step.

## The teams' harness

The LittleWhale preset with only these changes, which [`web/tests/catalog.test.mjs`](../../web/tests/catalog.test.mjs) checks:

| Option | Value | Why |
|---|---|---|
| `permission-modes.permissionMode` | full | Nobody is there to approve |
| `user-questions.askUser` | off | No agent may ask the person: a team asks on the ticket |
| `approval-flow.approvalParkSeconds` | 10 | The few calls that still ask are refused after the shortest wait |
| `repeated-calls.repeatIgnore` | the preset's, `subagent`, and `board_read` | A lead asks the same helper again, and reads the board again after changing it |
| `repeated-calls.repeatForceFinalAfter` | no limit | A repeated call is skipped but never ends the turn: an answer cut off gives no verdict, and each agent's step limit bounds it |
| `tool-call-timeout.toolTimeout` | 3600 | A call may be a helper's whole turn or a project's test suite |
| `os-sandbox.sandboxReadScope` | all | The project's tools (node, pnpm) are often installed in the user's home |
| `network-egress.shellNetwork` | allow | The project's tests start servers on the loopback interface; only the helpers that search have the web tools |
| `process-environment.extraEnv` | `GIT_COMMITTER_NAME=LittleWhale`, `GIT_COMMITTER_EMAIL=agent@littlewhale.invalid`, for Developer, QA, Documentation, and Merge | LittleWhale commits a board's work; under the preset's allowlist the shell's home is a folder of its own with no git identity, so without it a commit would fail. The author is the `Author:` line each call's first message gives |
| `os-sandbox.gitReadOnly` | on, for Viability, Architect, and Product | These teams work in the board's directory itself, and may not change its git folder. Only the git folder is protected: the Technical Product Manager's shell can still write files in the working tree (a test run's output, an install), which then hold back the story's merge until they are removed |

And per agent (`agentOptions`), nothing but: each agent's `agent-definition.agentMode` (the lead primary, the helpers subagents), its own `step-limit.maxSteps` (the table above) and `stepsLeftNotice`, in a team that commits, `os-sandbox.gitWorktreeCommits` on for each agent with the shell, so that it commits from the ticket's linked worktree, the Work Checker's `os-sandbox.gitReadOnly` on in every team, and `browser-agent-policy.browserFileScripts` at allow for the Test Writer, the Design Reviewer, and the Work Checker (the harness keeps the preset's block). The catalog test checks each agent's tools against the table above and each agent's options against this list.

Left as the preset has them: the swarm's memory in its facts mode with notices, and `session-store.retentionDays` with no limit. A ticket may wait in Feedback or User review for as long as the person takes, and the session saved on it must still be there when its team is resumed, so no time limit would be safe.

## The rules a project is given

[`rules/AGENTS.md`](rules/AGENTS.md) (the rules every agent reads) and [`rules/DEVELOPMENT.md`](rules/DEVELOPMENT.md) (how a change is made) are what the board writes, by program and as its first commit, into a repository with no instruction file of its own. They are general and true of any project: one change per task, the test first, the documentation kept true, what a commit and a task's description hold, English, licences kept. The rules of one role alone (branches, worktrees, who commits where) are in that role's prompt, not here. `AGENTS.md` leaves the test commands to be filled in, and says that whoever learns one during a task fills it in within that task.

## Ids

Fixed ids, so that boards and users' copies can refer to them: agents `1e0a0200-…-0000000000NN`, swarms `1e0a0210-…`, harnesses `1e0a0220-…`, workflows `1e0a0230-…`, boards `1e0a0240-…`, each numbered from 1.
