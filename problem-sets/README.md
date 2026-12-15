# Problem sets

The problems Agent training runs an agent on. A problem set is a directory: one `set.json` and one folder per problem, each problem the text that arrives at the agent and the files the work starts from. LittleWhale's own sets are here; a person's are in `~/.littlewhale/problem-sets/<folder>/`, with the same structure. The server reads both through [`web/problem-sets.mjs`](../web/problem-sets.mjs), LittleWhale's first.

| Folder | What it holds |
|---|---|
| [`base/`](base/README.md) | The base structure to copy, with one example problem. Go there to make a set of your own. |
| [`littlewhale/3d-spa-creation/`](littlewhale/3d-spa-creation/README.md) | "3D SPA creation": a 3D building to train on, a small 3D house kept aside. Go there to read or add to the first trial's problems. |
| [`littlewhale/3d-spa-development/`](littlewhale/3d-spa-development/README.md) | "3D SPA development": one development ticket the Architect's reference left for each of those stories, under its story and design note, the building's to train on, the house's kept aside. Go there to read or add to the Developer team's problems. |

## One set

```
<folder>/                the set's slug: a person's may not share one with LittleWhale's
  set.json
  problems/
    <problem>/
      problem.md         a first line "# <title>", then the text
      folder/            the files the work starts from; absent or empty means an empty folder
      above.json         only for a problem that arrives on a board, optional: the tickets above its own
```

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
  - `{ "on": "board", "board": "<board id>", "column": "<column role>", "type": "<ticket type>" }`: the problem becomes a ticket of that type, titled with the first line and described by the rest, in that column of a scratch copy of the board; the team the board's rules wake for it is woken as the board's pump wakes it. The set can be trained only on a place that team's workflow holds; otherwise the training window refuses it.
- `problems`: one entry per folder of `problems/`, with `dir` (the folder's name), `name`, and `side`, where the problem stands by default:
  - `train`: the agent is trained on it, and the adjuster sees it;
  - `aside`: kept aside, never shown to the adjuster; it shows whether a gain holds beyond the problems trained on;
  - `out`: not used.

### The tickets above a problem's own

A problem that arrives on a board may bring what stands above its ticket there, so that the team receives it as on a real board: under its parent, with the parent's notes, such as a story's design note. `above.json` lists those tickets, the topmost first and the parent last; one entry is a parent alone, more are its line of ancestors:

```json
[
  {
    "type": "story",
    "title": "A 3D building to walk through",
    "text": "A single page that shows a 3D building of three floors, …",
    "notes": ["Design note\n\nStory: As a person curious about a building, …"]
  }
]
```

- `type`: one of the board's ticket types; `title` and `text`: the ticket's title and description; `notes`: its notes, oldest first, each a text (none is `[]`).
- The board holds them as it would when the team receives the problem's ticket. The topmost is created by the person in the column where the team that breaks it down takes it; that team takes it, writes its notes, creates the next ticket under it (the problem's ticket last, in the set's column), and gives its verdict, so that each waits In progress for the tickets under it. The team that breaks a ticket down is the one that takes its type and creates in the column of the ticket under it; a board with no such team cannot take the set, and the training window says so.
- Ids follow the order of creation: the topmost is `T-1`, each ticket under it the next, the problem's ticket last. A text that names a ticket above by its id names it as the board numbers it.
- The tickets above are part of the problem: changing one of them makes it another problem, with another reference.

A problem without `above.json` is created by the person, alone, in the set's column.

A training keeps its own copy of the sides, so changing a problem's side for one training does not change the set. A problem's folder is copied for every run, never used in place.

## Making a set by hand

1. Copy [`base/`](base/README.md) to `~/.littlewhale/problem-sets/<a folder name>/`.
2. In `set.json`, give the set a name, write its `kind` in one sentence, and say how its problems arrive.
3. For each problem, write `problems/<folder>/problem.md` with a title line and the text, put the files the work starts from in `problems/<folder>/folder/`, and add the problem to `set.json` with its side. A problem that arrives on a board under other tickets lists them in `problems/<folder>/above.json` ([the tickets above](#the-tickets-above-a-problems-own)).
4. Keep at least one problem aside, of the same kind and size as those trained on.

The set appears in Agent training at once. A set that does not read shows the first problem found, such as `set.json: problems[1].side is train, aside, or out`, and cannot be chosen until it is repaired.

## Adding one to LittleWhale

Make it as above in `littlewhale/<folder>/`, give it a `README.md` that says the kind of work it trains on and how to add a problem to it, and link that README from the table above.
