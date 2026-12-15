# 3D SPA development

The kind of work this set trains on: one development ticket of a single-page application that draws a small 3D world a person walks through with the mouse and the keyboard, built test first in a new project.

Each problem arrives as a development ticket in To do of the [Software development](../../../boards/littlewhale/software-development.json) board, under its story, so the agent it trains is the lead of the board's Developer team: what is compared is what its team committed on the ticket's branch, what it left uncommitted, and what it left on the board, its notes and its verdict.

The problems are development tickets the Architect's reference left for the stories of [3D SPA creation](../3d-spa-creation/README.md), taken from the [reference library](../../../references/README.md) (`references/littlewhale/1e0a0230-0000-4000-8000-000000000002/3d-spa-creation/<story>/2/output.md`): of each story, a ticket that depends on no other and can be built in a project that holds only what a new project of the board holds. Each `problem.md` is the ticket's title, then its description as the reference wrote it, whole: its Story, Builds, Not touched, Accepted when and Evidence.

Each problem's `above.json` is the story above its ticket, as the same run of the same entry had it: the story's title and text as 3D SPA creation gives them, and the design note the Architect wrote on it, whole ([the tickets above](../../README.md#the-tickets-above-a-problems-own)). The board of a run then holds the story as `T-1`, created by the person, taken by the Architect, with its design note, waiting In progress, and the ticket as `T-2` under it, created by the Architect. The Architect's other notes on the story in that run, which list its other tickets by id, are not brought: those tickets are not on the run's board.

| Problem | Reference ticket | Side |
|---|---|---|
| `3d-building-stepping`: step a position by the keys held and the look direction | T-6 of "A 3D building" | `train` |
| `3d-house-look-and-move`: look with the mouse and move with the keys | T-5 of "A small 3D house" | `aside` |

Both start from an empty folder: the board makes it a new project, a git repository whose first commit is the rules a project with none is given ([`boards/littlewhale/rules/`](../../../boards/littlewhale/README.md)), as it does for a person's new project. The team works, as on a board, in a worktree on the ticket's own branch, cut from the story's. Both are one pure module of movement with its tests, of one kind and one size.

## Adding a problem

Take a development ticket of a reference entry of the Architect's workflow that depends on no other ticket (a ticket that depends on another needs that one's work, which a new project does not hold). Write `problems/<folder>/problem.md` with a first line `# <its title>`, then its description as the entry's `output.md` gives it under its `Created` line, whole. Write `problems/<folder>/above.json` with the story it came from and the design note the same run wrote on it, and add the problem to `set.json`'s `problems` with its side ([the structure](../../README.md#one-set)).
