# Self-Improvement

Self-Improvement is a workflow that improves LittleWhale itself. You launch it once and it runs until you stop it: in each cycle a team of six agents looks for one real bug in LittleWhale's code, makes sure no open pull request already covers it, builds the fix test-first, reviews it as a maintainer would, and publishes it as a [pull request](pull-requests.md) for you to review. A cycle that finds nothing worth your time publishes nothing. Then the next cycle starts.

It is not a special mode: it is a run of a predefined workflow on the same engine as any other, so everything its agents think and do is in the run's journal and trace. It is written for small models: each agent has one job, a short procedure, a step budget of its own, and a fixed form for its answer, and they hand their work to each other through files rather than through long messages.

## Before you start

- LittleWhale's source folder, the one the server runs from, must be a **git repository**: changes start from its code, and each pull request is a branch in it.
- `pnpm` must be installed: the workflow's working copy is set up like your own (`npm run setup`).
- You need an [online provider](providers-and-models.md) with a model that **calls tools** and has a **context window of at least 32,000 tokens**.
- It **spends tokens for as long as it runs**. A cycle is several agents' whole turns; choose a model whose price you are comfortable leaving on.

## Starting it

Click the **Self-Improvement** icon on the desktop. While its run is in progress, the icon opens that run instead.

1. **Model**: choose the model. It is checked at once, as the [Workflow Wizard](workflow-wizard.md#step-1-model)'s is, and becomes the model of all six agents: it is kept as the Self-Improvement workflow's [Model option](workflows.md#options), so it is proposed again next time, and the workflow's **Options** in Workflows change it too.
2. The window shows the three folders involved:

   | Folder | What it is |
   |---|---|
   | **LittleWhale's source folder** | Where the code comes from, and where each pull request's branch goes. Its files are never changed |
   | **Working copy** | A clone of that repository, in `~/.littlewhale/environments/littlewhale-self-improvement`: the only place the agents write |
   | **Pull requests** | One record per pull request, in `~/.littlewhale/pull-requests` |

3. Click **Start Self-Improvement**. The first time, the working copy is made (**Copying the code…**) and set up (**Installing its dependencies…**, about a minute); a failure shows what went wrong, with **Try Again**. Then the window closes and the run's canvas opens.

## A cycle

The workflow is one harness, **Self-Improvement**, with an arrow to itself that starts a new conversation each time ([Workflows](workflows.md)). Each conversation is one cycle, run by the **Improvement Coordinator**, which does none of the work itself: it launches one specialist at a time and decides by the first line of each answer.

| Stage | Agent | What it does | It answers |
|---|---|---|---|
| Find | **Idea Scout** | Reads the ledger of ideas already investigated, lets chance choose one file among those that read values from outside (what a person types, a client sends, a model writes, a file holds), and tries one of its functions with such values. It proposes a bug only when four things hold: it saw it, it can name the line that causes it, the value really arrives there past whatever checks it first, and it saw the harm a person meets. A missing test is not a finding. It writes a proposal with the evidence, the cause, the effort, and the benefit | `PROPOSAL` or `NOTHING` |
| Check | **PR Checker** | Lists the open pull requests and reads those that might overlap | `CLEAR` or `COVERED` |
| Judge | **Idea Judge** | Asks, in order, and rejects at the first no: is it real (it runs the evidence again), explained (it follows the value to the line named as the cause), reachable (it reads the callers and what stands before them), does it matter (the harm is shown, not told), is the behavior unintended (no test asserts it, and code ported from another project does not simply do what its original does), is the fix right for the values that work today and does it cover every place with the same fault, is it small. When in doubt it rejects. An accepted idea gets a plan of small steps, the test first | `ACCEPT` or `REJECT` |
| Build | **TDD Coder** | Follows the plan: the failing test, the smallest change that passes it, the unit tests, the documentation, and the development-log entry. A first test that passes means the proposal was wrong, and it stops | `DONE` or `BLOCKED` |
| Test | **QA Tester** | Reviews the change as its maintainer would: does it make sense, should it cover more, is it right as it is. It reads the diff, runs the tests itself, writes an end-to-end test that meets the problem from outside (through the server's HTTP API or the engine's API), takes the fix out to see that test and the unit test fail, runs the evidence again, and writes the pull request's title and description. It sends a change back with its problems, and discards one that is not worth your time or whose fault it cannot show from outside | `PASS`, `FAIL`, or `DISCARD` |
| Publish | **Improvement Coordinator** | Runs the unit tests and the changed end-to-end tests itself, and publishes the change as a pull request only when none fails, no line of an existing test was changed, and the change has its end-to-end test. Then it writes the ledger and reports | |

- A scout looks at one file in a short turn, and usually finds nothing there. A scout that finds nothing, or an idea that is covered or rejected, uses up one attempt, and the next scout is launched: five attempts at most in a cycle.
- A change that fails QA goes back to the coder with the problems, twice at most. One that QA discards is dropped.
- **Most cycles publish nothing, on purpose.** A pull request costs the team a few cents and costs you the time to read it, so every agent is told to drop an idea when in doubt. A cycle that publishes nothing still ends with a report that says what was tried and why it was dropped; the next one starts all the same.
- **One at a time**: one idea, one specialist, one pull request. Nothing runs side by side.
- **At most ten pull requests wait for you.** With ten open, a cycle builds nothing: it waits nine minutes and reports `waiting for review`, until you merge one or delete its branch. Change the number in the harness's **Pull requests** options (**Open pull requests at most**) of a copy of your own.

The pull request follows [DEVELOPMENT.md](../DEVELOPMENT.md): a title that says what the change does, and a description with **Problem**, **Change**, **Tests**, and **Notes**.

## Where things are

| What | Where |
|---|---|
| The code being changed | The working copy. Each cycle starts by putting it on the latest commit of the branch your source folder has checked out; work left over from a cycle that failed is put in a git stash there, not lost |
| The ledger | `.littlewhale/self-improvement/ledger.md` in the working copy: one line per idea, with what became of it |
| The cycle's files | `.littlewhale/self-improvement/cycle/` in the working copy: `proposal.md`, `decision.md`, `implementation.md`, `qa.md`, and `pull-request.md`. Each cycle moves the last one's to `.littlewhale/self-improvement/previous/` |
| Each pull request's branch | In your source folder's repository: `self-improvement/<number>-<title>`, one commit |
| Each pull request's record | `~/.littlewhale/pull-requests/<repository>/<number>-<title>.md`, with its diff beside it |

## Reviewing what it made

Each pull request is a branch in your own repository, so you review and merge it with git, from your source folder:

```sh
git branch --list "self-improvement/*"
git diff main...self-improvement/3-refuse-an-empty-workflow-name
git merge --squash self-improvement/3-refuse-an-empty-workflow-name
```

Delete the branch of one you do not want. The records follow: a pull request reads **merged** once its change is in the base branch and **closed** once its branch is gone, and the next cycles start from the code as you left it. [Pull requests](pull-requests.md) has the details.

## Watching and stopping it

The run shows on the desktop and in [Runs](runs.md) like any other.

- The journal shows each cycle's report. The canvas shows the coordinator and, under it, the specialists of the **current** cycle; earlier cycles' traces stay in the run's logs.
- **Pause** holds it and **Resume** lets it go on. **Stop** ends it; the working copy, the ledger, and the pull requests stay, and the next start goes on from them.
- When three answers in a row are errors (a provider that is down, a key without credit), the run pauses by itself rather than spend on nothing. **Resume** it once the cause is fixed.
- To talk to the coordinator, select the **Self-Improvement** node and write: it reads your message at its next step.

## What it may touch

The harness holds the **LittleWhale** preset with the changes an unattended run on a codebase needs ([Harnesses](harnesses.md)):

- Commands run in the OS sandbox and **write only inside the working copy**. They may read outside it, because the project's tools (`node`, `pnpm`) are often installed in your home folder.
- **Nothing asks for approval**, and no agent may ask you a question: nobody is expected to be there. The one command that still needs a person, `rm`, is refused after ten seconds; the agents move files aside instead.
- The shell's **network is open**, because the project's tests start servers on the loopback interface.
- Your source folder is touched in one way only: the engine adds each pull request's branch to its repository. Its files, its checked-out branch, and its other branches are never changed.

## Making it yours

The six agents, the swarm, the harness, and the workflow are predefined items in the **LittleWhale** → **Self-Improvement** folder of each view, and their prompts are in the [prompt library](libraries.md#prompts) under **LittleWhale** → **agents** → **Self-Improvement**. Duplicate them to change a prompt, give one agent a larger model of its own (the Idea Judge and the QA Tester first, since judging whether a change is worth having is where a small model is weakest: an agent with a model keeps it, the others run on the workflow's), or point the harness's **Pull requests** options at another repository; then launch your copy from [Runs](runs.md) with the working copy as its environment.

## Limits

- It improves LittleWhale's own code. To run the same team on another project, duplicate the items and rewrite the parts of the prompts that describe the project.
- Pull requests are internal: branches in your repository and records on your machine. Nothing is pushed anywhere.
- Every pull request starts from your code as it is when its cycle starts, not from the earlier pull requests you have not merged: two of them may touch the same lines.
- A small model builds a change well and judges its worth badly. While the team was tuned, `qwen4-35b-a3b` published fifteen pull requests, and a strict review kept two, each trimmed: one test, and one fix, which was the first pull request made under the final rules. The others tested code no value can reach, repeated a test, fixed what nobody meets, or changed a behavior that was chosen. Each of those faults became a rule or a check of the cycle, so expect many cycles for one pull request (about twenty for that fix), and read each one as you would a newcomer's: check first that you can reproduce the harm it describes, and look at what its tests touch.
