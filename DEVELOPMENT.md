# Developing LittleWhale

How a change to LittleWhale is made and published, so that every pull request reads the same whoever wrote it: a person, a coding agent, or LittleWhale's own [Self-Improvement](docs/self-improvement.md) workflow. [AGENTS.md](AGENTS.md) holds the standing orders and the commit attribution; [engine/docs/contributing.md](engine/docs/contributing.md) holds the rules for code under `engine/`. This page is about the change itself and its pull request.

## One change

A pull request holds **one change**: one bug fixed, one gap closed, one behavior added. A reviewer can read it in one sitting, and it can be reverted alone.

- Change only what the change needs. No refactor, rename, or reformatting on the way.
- Never edit `vendor/`. Never edit a generated document by hand (`engine/docs/options.md`, `engine/docs/tools.md`, the counts table of `engine/README.md`): run `npm run docs`.
- A change that grows past a few files of code is two changes: publish the first, then the second.

## Test first

1. Write the test that shows the problem, and see it fail for the right reason.
2. Make the smallest change that makes it pass.
3. Run the file, then everything.

| What | Command |
|---|---|
| One test file | `node --test <file>` |
| Every unit test (about 20 seconds) | `npm test` |
| One end-to-end file | `node --test <file>.e2e.mjs` |
| Every end-to-end test (minutes) | `npm run test:e2e` |
| Every class of the engine has an end-to-end test | `npm run test:e2e:coverage` |
| The generated documents | `npm run docs` |

Unit tests are `<name>.test.mjs` beside the code under `engine/`, and `web/tests/<name>.test.mjs` for the Web interface. End-to-end tests are `<name>.e2e.mjs` in a module's `e2e/` folder and in `web/tests/e2e/`; they drive the engine or the server only through its public API. A test's name is the behavior as a sentence: `a workflow name longer than the limit is refused`. Never weaken or delete a test to make a change pass.

## What goes with the code

A change is complete when it carries, in the same commit:

- its **tests**;
- the **documentation of the present**: the module's `README.md` when it describes the behavior, and the page of the [user guide](docs/README.md#maintaining-this-guide) when a user sees the change;
- one **development-log entry**, `.agents/notes/YYYY-MM-DD-short-topic.md`: a `# Title`, then what changed and why in a few sentences in the past tense, with links to the code ([how to write one](.agents/notes/README.md)).

## The pull request

### Branch

`<kind>/<short-topic>` in lower case with hyphens, such as `fix/empty-workflow-name`. LittleWhale's pull request tools name the branch themselves, from the pull request's number and title (`self-improvement/12-refuse-an-empty-workflow-name`).

### Title

The title says **what the change does**, as an order, and becomes the commit's first line:

- one sentence in the imperative: `Refuse an empty workflow name`, `Keep a run's newest thousand messages`;
- at most 70 characters, a capital first, no full stop, no prefix (`fix:`, `feat:`), no issue number;
- about the behavior, not the code: `Refuse an empty workflow name`, not `Fix normalizeWorkflow` or `Fix bug`.

### Description

Four sections, always these, in this order. Write `None.` under a section with nothing to say.

```markdown
## Problem

What is wrong or missing, for whom, and how to see it: the command or the steps, what happens, and what should happen.

## Change

What the change does, in plain words, then each file with one line on what changed in it.

## Tests

Each test added (its file and its name), and each command run with its result in numbers.

## Notes

What a reviewer should look at twice, what was left out on purpose, and what is left for later.
```

Write it for a reviewer who has not seen the code: complete sentences, the real commands and their real output, no praise of the change.

### Before it is published

- [ ] The new test failed before the change and passes with it.
- [ ] `npm test` passes; so does every end-to-end file the change touches, and `npm run test:e2e:coverage` when a file under `engine/` changed.
- [ ] `git diff` holds only this change: no leftover print, commented-out code, or scratch file.
- [ ] The documentation and the development-log entry are in.
- [ ] The title and the description follow this page.

### Commit

One commit per pull request. Its first line is the title; its body is the description. Who authors it and which trailers it carries is in [AGENTS.md](AGENTS.md#commit-attribution).

## Internal pull requests

LittleWhale's agents publish with the engine's pull request tools ([Pull requests](docs/pull-requests.md)): a pull request is a branch with one commit in this repository, and a record in `~/.littlewhale/pull-requests/`. Review and merge one with git:

```sh
git log --oneline main..self-improvement/12-refuse-an-empty-workflow-name
git diff main...self-improvement/12-refuse-an-empty-workflow-name
git merge --squash self-improvement/12-refuse-an-empty-workflow-name   # or git merge, or git cherry-pick
git branch -D self-improvement/12-refuse-an-empty-workflow-name          # a rejected one: delete its branch
```

A pull request's record follows what git says: merged once its change is in the base branch, closed once its branch is gone without it.
