# 3D SPA development

The kind of work this set trains on: one development ticket of a single-page application that draws a small 3D world a person walks through with the mouse and the keyboard, built test first in a new project.

Each problem arrives as a development ticket in To do of the [Software development](../../../boards/littlewhale/software-development.json) board, so the agent it trains is the lead of the board's Developer team: what is compared is the files its team made and what it left on the board, its notes and its verdict.

The problems are development tickets the Architect's reference left for the stories of [3D SPA creation](../3d-spa-creation/README.md), taken from the [reference library](../../../references/README.md) (`references/littlewhale/1e0a0230-0000-4000-8000-000000000002/3d-spa-creation/<story>/2/output.md`): of each story, a ticket that depends on no other and can be built in a project that holds only what a new project of the board holds. Each `problem.md` is the ticket's title, then its description as the reference wrote it, whole: its Story, Builds, Not touched, Accepted when and Evidence.

| Problem | Reference ticket | Side |
|---|---|---|
| `3d-building-stepping`: step a position by the keys held and the look direction | T-6 of "A 3D building" | `train` |
| `3d-house-look-and-move`: look with the mouse and move with the keys | T-5 of "A small 3D house" | `aside` |

Both start from an empty folder: the board makes it a new project, a git repository whose first commit is the rules a project with none is given ([`boards/littlewhale/rules/`](../../../boards/littlewhale/README.md)), as it does for a person's new project. Both are one pure module of movement with its tests, of one kind and one size.

A ticket arrives alone: it is the only ticket on the board, created by the person, with no story above it, so the story's design note, which a ticket created by the Architect has on its parent, is not shown to the team.

## Adding a problem

Take a development ticket of a reference entry of the Architect's workflow that depends on no other ticket (a ticket that depends on another needs that one's work, which a new project does not hold). Write `problems/<folder>/problem.md` with a first line `# <its title>`, then its description as the entry's `output.md` gives it under its `Created` line, whole, and add it to `set.json`'s `problems` with its side ([the structure](../../README.md#one-set)).
