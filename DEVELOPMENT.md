# Developing LittleWhale

How a change to LittleWhale is made and published, so that every pull request reads the same whoever wrote it: a person, a coding agent, or the teams of LittleWhale's own [Self-Improvement](docs/self-improvement.md) board. [AGENTS.md](AGENTS.md) holds the standing orders and the commit attribution. A folder with development rules of its own has a `DEVELOPMENT.md` beside its README: [engine/DEVELOPMENT.md](engine/DEVELOPMENT.md) for the engine, [web/DEVELOPMENT.md](web/DEVELOPMENT.md) for the Web interface, [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the user guide, and [references/DEVELOPMENT.md](references/DEVELOPMENT.md) for the reference entries LittleWhale carries. This page is about the change itself and its pull request.

## One change

A pull request holds **one change**: one bug fixed, one gap closed, one behavior added. A reviewer can read it in one sitting, and it can be reverted alone.

- Change only what the change needs. No refactor, rename, or reformatting on the way.
- Never edit `vendor/`. Never edit a generated document by hand (`engine/docs/options.md`, `engine/docs/tools.md`, the counts table of `engine/README.md`, the lists of `engine/features/README.md` and `engine/tools/README.md`): run `npm run docs`.
- A change that grows past a few files of code is two changes: publish the first, then the second.
- Keep nothing compatible with the past. Until numbered releases start ([AGENTS.md](AGENTS.md#standing-orders)), a change has no migration, reads no old format and no absent field, and keeps no alias for an old name: what was saved before is reset, not converted.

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
- the **documentation of the present**: the module's `README.md` when it describes the behavior, and the page of the [user guide](docs/DEVELOPMENT.md) when a user sees the change;
- the **index above it**: a change that adds a main folder, or moves one, updates the README of the folder above it, as [How the repository is documented](#how-the-repository-is-documented) says;
- one **development-log entry**, `.agents/notes/YYYY-MM-DD-short-topic.md`: a `# Title`, then what changed and why in a few sentences in the past tense, with links to the code ([how to write one](.agents/notes/README.md)).

## Designing an agent, a team, or a board

LittleWhale's own agents, swarms, harnesses, workflows, boards, prompts, and tool descriptions are made by [the maxims LittleWhale is built by](docs/maxims.md). Read that page before you change one. The rules that bind the one making the change:

- Put in front of a model only what it needs now, behind a short index whose lines say when to go further ([progressive disclosure](docs/maxims.md#progressive-disclosure)).
- Give each agent one task, with the minimum of context and of instructions, and review it by what it did of its task and what it did beyond it ([focus](docs/maxims.md#focus)).
- Keep an agent in its job by its role and its tools, and explain its role rather than adding a prohibition ([limits from construction](docs/maxims.md#limits-from-construction)).
- A lead asks its collaborators and produces its own deliverable; it does not touch ([the mould of every lead](docs/maxims.md#the-mould-of-every-lead)).
- Write a board's rules about a ticket or its creator, never about a named role ([order from rules](docs/maxims.md#order-from-rules), [the one who asked judges](docs/maxims.md#the-one-who-asked-judges)).
- Keep an asker's saved context for the return of what it asked ([the attention snapshot](docs/maxims.md#the-attention-snapshot)).
- Correct an agent for a model in general terms that name neither the case nor its answer ([agent training](docs/maxims.md#agent-training)).

A change that departs from a maxim says which and why under **Notes** in its pull request.

## How the repository is documented

A reader, a person or an agent, first sees a short index and opens only the branch it needs. So the documentation is a tree of READMEs, and the instructions for changing a folder's code sit beside its README in a `DEVELOPMENT.md`. Two rules keep it so.

**The tree of READMEs.**

1. A README lists the folders directly under it that a reader may need: each one's name, a link to its README, and one line that says what the folder holds and when to go there. The root README names `docs/`, links `docs/README.md`, and leaves the guide's pages to it.
2. A main folder, one that a README above names, has a README of its own. A folder whose whole content the line above already says needs none, and is named without a link.
3. What a README names exists, and a folder that has a README is never named without the link to it.
4. A folder's README says what the folder holds, how it is laid out, and how to add an item to it.
5. An index goes one level down: it describes the folders directly under it and leaves their content to their own READMEs.

**`DEVELOPMENT.md` beside the README.**

1. The instructions for changing a folder's code (its conventions, its tests, and its commands) are in a `DEVELOPMENT.md` in that folder, never in its README or in a page of another name.
2. A README with a `DEVELOPMENT.md` beside it says so near its top, with a link.
3. A `DEVELOPMENT.md` is the one way in to its folder's development instructions. It may link a longer page about one part of the work, with a line saying when to read it.
4. This page is about a change and its pull request; a folder's `DEVELOPMENT.md` is about that folder's code and links this page.

Neither rule applies under `vendor/`, where each tree keeps its own, nor to [`boards/littlewhale/rules/DEVELOPMENT.md`](boards/littlewhale/rules/DEVELOPMENT.md), which is the rules file a board gives to another project. Nor do they apply under [`inference/share/`](inference/share/README.md), the shared directory of the LWIE contest: two branches keep it identical and neither may write on the other outside it, so nothing in it can depend on a README above it. [`engine/scripts/readme-tree.test.mjs`](engine/scripts/readme-tree.test.mjs), run by `npm test`, checks that each README is linked from the README above it, that each `DEVELOPMENT.md` is linked from the README beside it, that no `contributing.md` exists, that [AGENTS.md](AGENTS.md#repository-layout) and the root [README](README.md#repository-layout) name the same folders, and that the root README names every top-level folder.

## The pull request

### Branch

`<kind>/<short-topic>` in lower case with hyphens, such as `fix/empty-workflow-name`. LittleWhale's pull request tools name the branch themselves, from the pull request's number and title (`12-refuse-an-empty-workflow-name`).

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

An agent given the engine's pull request tools publishes with them ([Pull requests](docs/pull-requests.md)): a pull request is a branch with one commit in this repository, and a record in `~/.littlewhale/pull-requests/`. Review and merge one with git:

```sh
git log --oneline main..12-refuse-an-empty-workflow-name
git diff main...12-refuse-an-empty-workflow-name
git merge --squash 12-refuse-an-empty-workflow-name   # or git merge, or git cherry-pick
git branch -D 12-refuse-an-empty-workflow-name          # a rejected one: delete its branch
```

A pull request's record follows what git says: merged once its change is in the base branch, closed once its branch is gone without it.
