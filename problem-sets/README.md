# Problem sets

The problems Agent training runs an agent on. A problem set is a directory: one `set.json` and one folder per problem, each problem the text that arrives at the agent and the files the work starts from. LittleWhale's own sets are here; a person's are in `~/.littlewhale/problem-sets/<folder>/`, with the same structure. The server reads both through [`web/problem-sets.mjs`](../web/problem-sets.mjs), LittleWhale's first.

| Folder | What it holds |
|---|---|
| [`base/`](base/README.md) | The base structure to copy, with one example problem. Go there to make a set of your own. |
| [`littlewhale/3d-spa-creation/`](littlewhale/3d-spa-creation/README.md) | "3D SPA creation": a 3D building to train on, a small 3D house kept aside. Go there to read or add to the first trial's problems. |
| [`littlewhale/3d-spa-development/`](littlewhale/3d-spa-development/README.md) | "3D SPA development": two moments of the board, each a development ticket the Architect's reference left for one of those stories, under its story and design note, the building's to train on, the house's kept aside. Go there to read or add to the Developer team's problems. |

## One set

```
<folder>/                the set's slug: a person's may not share one with LittleWhale's
  set.json
  problems/
    <problem>/
      problem.md         a first line "# <title>", then the text; for a moment of a board, its name and what the moment is
      folder/            the files the project holds before the work starts; absent or empty means an empty folder
      before.json        a moment of a board only: what happened on the board, in order, before the team is called
      work/…             a moment of a board only: the files of each commit before.json lists
```

A problem's folder holds nothing else: a file the reader does not know, such as a misspelt `befor.json`, is the set's first problem, since a problem posed without part of itself would be another problem.

`set.json`:

```json
{
  "name": "Command-line tools",
  "kind": "A small command-line tool written from a one-paragraph request.",
  "arrives": { "on": "message" },
  "problems": [
    { "dir": "word-count", "name": "Count words", "side": "train" },
    { "dir": "csv-sum", "name": "Sum a CSV column", "side": "train" },
    { "dir": "line-sort", "name": "Sort lines", "side": "aside" }
  ]
}
```

- `name`: what the set is called in Agent training.
- `kind`: what every problem of the set shares. A training's changes may not name it: what is trained applies to all the agent's work on that model, not only to work of this kind.
- `arrives`: how a problem reaches the agent.
  - `{ "on": "message" }`: the text of `problem.md`, without its title line, is the first message of the agent's node, as a person's message in a run.
  - `{ "on": "board", "board": "<board id>", "column": "<column role>", "type": "<ticket type>" }`: the problem reaches the agent on a scratch copy of that board, its team called as the board's pump calls it. The set can be trained only on a place that team's workflow holds; otherwise the training window refuses it. A problem on a board is one of two things:
    - **a ticket**: `problem.md` becomes a ticket of the set's `type`, titled with the first line and described by the rest, created by the person in the set's `column`; the team the board's rules give it is called on it.
    - **a moment of the board**: the problem's folder holds `before.json`, what happened on the board before the team is called ([A moment of a board](#a-moment-of-a-board)). `problem.md` is then the problem's name and, for whoever reads the set, what the moment is; no ticket is made from it.

    `column` and `type` say where a problem that is a ticket is put: a set with one needs them, and a set whose problems are all moments leaves them out (`{ "on": "board", "board": "<board id>" }`).
- `problems`: one entry per folder of `problems/`, with `dir` (the folder's name), `name`, and `side`, where the problem stands by default:
  - `train`: the agent is trained on it, and the adjuster sees it;
  - `aside`: kept aside, never shown to the adjuster; it shows whether a gain holds beyond the problems trained on;
  - `out`: not used.

### A moment of a board

Most teams of a board work on what other teams made: a peer reviewer on a change a developer handed over, a ticket's creator on its ticket back in Resolved, QA on a story's branch that holds its tasks' merged work, a merger on two branches git could not join. A problem for such a team is a moment of the board: `before.json` lists, in order, what happened on the board before the team is called, and the run does each of those things on its scratch board as the board would have done it. Then the team is called on the first call the board offers it.

`before.json` is a list with at least one entry. Each entry is one of the board's own acts, written as the board's rules take it: `type`, `actor` (an actor's id on the board, `human` for the person), and that act's own fields, as [`web/public/board.js`](../web/public/board.js) (`apply`) reads them:

| `type` | What it is | Its fields |
|---|---|---|
| `create` | someone creates a ticket | `ticketType`, `title`, `description`, `column`, and when it has them `parent`, `dependsOn`, `working` |
| `take` | a team takes a ticket the board offers it: its call starts | `ticket` |
| `note` | a note on a ticket | `ticket`, `note`, `kind` (`note` by default, or `drift`) |
| `advance`, `ask`, `return` | the verdicts of the team a ticket is assigned to | `ticket`, `note` when it has one, `column` for a `return` |
| `approve`, `reopen`, `cancel` | the verdicts of a ticket's creator | `ticket`, `note` |
| `attempt` | a call that ended without a verdict | `ticket`, and `arrival` as the board recorded it; left out, it counts against the ticket as it stands |
| `move`, `user-approve`, `user-reject` | the person's own | `ticket`, `column` for a move, `note` |
| `merge-done` | the board merged a ticket in Done into its parent's branch, or into the project's branch for a ticket with no parent | `ticket`; `actor` left out or `system`, as the board's events name it |
| `merge-ticket` | git could not merge it, and the board made a merge ticket for a merger | `ticket`; `actor` left out or `system` |
| `work` | a team committed on its ticket's branch | see below |
| `called` | the board called the team that created a ticket on it, back with it in Resolved or Feedback: a call that starts with no take | `ticket`, and nothing else |

The board's other acts (`branch`, `snapshot`, `call`, `merge-held`) are the run's own: the run makes them as a board does. No entry carries `run`, `revision` or `at`: a recorded moment holds no run, no revision and no time, and the run gives its own acts theirs. `system` names only the board's own two acts.

`work` and `called` are the two entries that are not acts of the board. The list holds the start of every call: a `take` for a call that takes a ticket, and a `called` for a call the board makes without one, such as the Architect's check of a task its review approved: `{ "type": "called", "actor": "architect", "ticket": "T-2" }`. Its place matters: before that call the board brings the task's work up to date with the branch above it, which a later merge of the task may need.

A `work` entry:

```json
{ "type": "work", "actor": "developer", "ticket": "T-2", "files": "work/1", "removed": ["src/old.js"], "message": "Add the movement module", "commit": "bf06435e5684591dace1ad533af6d702c695c5b6" }
```

`files` is a folder of the problem, beside `problem.md` (never inside `folder/`): its files are written over the ticket's work folder at the same paths. `removed`, when there is any, lists the paths the commit deletes. A commit that only removes files leaves `files` out, since git keeps no empty folder: such an entry needs at least one path in `removed`. `message` is the commit's message. `commit`, optional, is the full hash the commit had when the moment was recorded (40 characters, 0-9 and a-f): the run makes the commit anew, with another hash, and in every later entry's `note`, `description` and `title` it replaces that hash, whole or abbreviated to 7 characters or more, with the hash of the commit it made, so that a later text naming the commit names one that exists in the run's repository. The ticket must be taken by that actor, in a place where its call commits: a worktree of a ticket with work of its own, or the folder of a merge. Several `work` entries in a row are several commits.

A commit the team made as a merge, such as a Developer merging its story's branch into its task's to resolve a conflict, or a Merger's merge on a merge ticket, says which branch it merged in with `merges`: the id of the ticket whose branch it merged into the folder it works in, or `base` for the project's own branch. The run then makes a merge commit, whose second parent is the tip of that branch at that point of the list, and whose files are exactly those of its first parent with the entry's `files` written over them and its `removed` paths deleted, as for any commit, conflict resolutions included: git's own merging decides nothing. Without `merges`, it would be an ordinary commit, and a later merge of that ticket's branch by the board would not go through as it did. A merge may change nothing against its first parent beyond joining the histories, so an entry with `merges` may leave out both `files` and `removed`. The run stops, naming the entry, when the ticket it names does not exist or has no branch yet, or when the folder already holds that branch whole.

```json
{ "type": "work", "actor": "developer", "ticket": "T-5", "files": "work/11", "message": "Merge the story's branch, keeping both changes", "merges": "T-1" }
```

How the run does each entry:

- an act of the board goes through the board's own rules; one they refuse stops the run, and the training window says so before Train, naming the entry and giving the board's own words: `problems/review/before.json[5] (advance of T-2 by developer): Only the actor T-2 is assigned to may advance it, …`;
- a `take` makes the place of that call first, as the board makes it for the team: a worktree on the ticket's own branch, cut from its parent's, with the branches the board records;
- a `called` makes the place of that call as the board makes it for a ticket back with its creator: where the ticket's work is checked out, brought up to date with the branch above it (git merges that branch in when the work does not hold it yet); a folder made for that call alone is closed when the call ends, as the board closes it;
- a call of the list is over at its team's verdict or attempt on its ticket, when its ticket moved under it (closed, gone, back in a column, or given to someone else), or when the same team is called again: a team has one call at a time;
- a `work` entry is committed in that place, as a merge of the branch it names when it gives `merges`, with the author and trailer the board gives the team there (where no git identity is set, as in a training, LittleWhale, with no trailer); from then on, the texts of later entries name the commit by the hash the run made for it, when the entry gives its recorded `commit`;
- a `merge-done` first merges the ticket's branch by git as the board does, as a fast-forward; when the moment's files do not allow it, the run stops and says so. The ticket's work folder is then closed, as the board closes it once a ticket is merged;
- a `merge-ticket` changes no branch: joining them is the merger's work.

Ids are the board's: `T-1`, `T-2`, … in the order tickets are created, those the board creates by itself counted (the review ticket a hand-over makes, a merge ticket). A text that names a ticket names it as the board numbers it.

When the list is done, the team is called on **the first item the board's queue offers a team that runs the place's workflow**. A call of the list that is not over is still under way: that team is busy, as it was on the board, and the run never goes on with its call. A moment after which the board calls no such team cannot be trained on that place, and the training window says so: `After what before.json lists, Software development calls no team that runs QA.` So the list ends before the call the team is trained on: that call, listed as a `take` or a `called`, would already be made, and its team busy.

The call always starts a new conversation: a recorded moment holds no team's conversation to go back to. What the run's output lists is what changed in the folder the call worked in, from the head and files it started with, committed or not; nothing the moment made is part of it.

The moment is part of the problem, its acts and the bytes of each commit's files included: changing it makes another problem, with another reference.

An example: the Peer reviewer called on the review of a change. The person created a story; the Architect took it, wrote its design note, created one development task under it and advanced the story; the Developer took the task, committed one change, and handed it over, which made the review ticket `T-3`.

```
problems/walls-review/
  problem.md
  before.json
  work/1/src/walls.js
  work/1/test/walls.test.js
```

`problem.md`:

```markdown
# The walls under review

The Developer built the walls of the house, test first, and handed the task over. The board calls the Peer reviewer on its review.
```

`before.json`:

```json
[
  { "type": "create", "actor": "human", "ticketType": "story", "title": "A house to walk through", "description": "A single page that shows a small house a person walks through.", "column": "refinement" },
  { "type": "take", "actor": "architect", "ticket": "T-1" },
  { "type": "note", "actor": "architect", "ticket": "T-1", "kind": "note", "note": "Design note\n\nOne page, index.html; the walls are data in src/walls.js." },
  { "type": "create", "actor": "architect", "ticketType": "development", "title": "Build the walls", "description": "Story: …\nBuilds: src/walls.js and its test.\nNot touched: the page.\nAccepted when: node --test passes.", "column": "todo", "parent": "T-1" },
  { "type": "advance", "actor": "architect", "ticket": "T-1" },
  { "type": "take", "actor": "developer", "ticket": "T-2" },
  { "type": "work", "actor": "developer", "ticket": "T-2", "files": "work/1", "message": "Build the walls" },
  { "type": "advance", "actor": "developer", "ticket": "T-2", "note": "The walls are built, with their test." }
]
```

The set's `arrives` is `{ "on": "board", "board": "1e0a0240-0000-4000-8000-000000000001" }`. The Developer's advance made `T-3`, "Review T-2: Build the walls", in To do, so the board wakes the **Peer reviewer**: the set reaches the Peer Review workflow, and no other team's. The reviewer works in the task's worktree, which holds the Developer's commit. Add `{ "type": "take", "actor": "reviewer", "ticket": "T-3" }` and `{ "type": "advance", "actor": "reviewer", "ticket": "T-3", "note": "Holds." }`, and the task goes back to its creator in Resolved: the moment then wakes the Architect, on its creator's check. Add then `{ "type": "called", "actor": "architect", "ticket": "T-2" }`, `{ "type": "approve", "actor": "architect", "ticket": "T-2", "note": "Accepted." }` and `{ "type": "merge-done", "actor": "system", "ticket": "T-2" }`, and the task is merged into the story's branch: the story, all of its tasks merged, goes back to its creator, you, in Resolved, and the board calls no team; a QA task the Architect had created depending on `T-2` would now be QA's.

A training keeps its own copy of the sides, so changing a problem's side for one training does not change the set. A problem's folder is copied for every run, never used in place.

## Making a set by hand

1. Copy [`base/`](base/README.md) to `~/.littlewhale/problem-sets/<a folder name>/`.
2. In `set.json`, give the set a name, write its `kind` in one sentence, and say how its problems arrive.
3. For each problem, write `problems/<folder>/problem.md` with a title line and the text, put the files the work starts from in `problems/<folder>/folder/`, and add the problem to `set.json` with its side. A problem that is a moment of a board, a team called on what other teams made, lists what happened before in `problems/<folder>/before.json`, with the files of its commits beside it ([A moment of a board](#a-moment-of-a-board)).
4. Keep at least one problem aside, of the same kind and size as those trained on.

The set appears in Agent training at once. A set that does not read shows the first problem found, such as `set.json: problems[1].side is train, aside, or out`, and cannot be chosen until it is repaired.

## Adding one to LittleWhale

Make it as above in `littlewhale/<folder>/`, give it a `README.md` that says the kind of work it trains on and how to add a problem to it, and link that README from the table above.
