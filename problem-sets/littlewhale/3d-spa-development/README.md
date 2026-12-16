# 3D SPA development

The kind of work this set trains on: one development ticket of a single-page application that draws a small 3D world a person walks through with the mouse and the keyboard, built test first in a new project.

Each problem is a moment of the [Software development](../../../boards/littlewhale/software-development.json) board ([A moment of a board](../../README.md#a-moment-of-a-board)): a story under which the Architect left one development ticket in To do. The board's next call is the Developer team's, on that ticket, so the agent it trains is the lead of that team: what is compared is what its team committed on the ticket's branch, what it left uncommitted, and what it left on the board, its notes and its verdict.

The tickets are development tickets the Architect's reference left for the stories of [3D SPA creation](../3d-spa-creation/README.md), taken from the [reference library](../../../references/README.md) (`references/littlewhale/1e0a0230-0000-4000-8000-000000000002/3d-spa-creation/<story>/2/output.md`): of each story, a ticket that depends on no other and can be built in a project that holds only what a new project of the board holds.

Each problem's `before.json` is what happened on the board before the Developer team is called, as the same run of the same entry had it:

1. the person creates the story in Refinement, with its title and text as 3D SPA creation gives them;
2. the Architect takes it, and writes on it the design note it wrote in that run, whole;
3. the Architect creates the development ticket in To do under the story, with the ticket's title and description as the reference wrote them, whole: its Story, Builds, Not touched, Accepted when and Evidence;
4. the Architect advances the story, which waits In progress for the ticket under it.

The board of a run then holds the story as `T-1` and the ticket as `T-2`, and calls the Developer team on `T-2`. The Architect's other notes on the story in that run, which list its other tickets by id, are not brought: those tickets are not on the run's board. Each `problem.md` is the problem's name and these steps in a few sentences.

| Problem | Reference ticket | Side |
|---|---|---|
| `3d-building-stepping`: stepping in the 3D building, a position stepped by the keys held and the look direction | T-6 of "A 3D building" | `train` |
| `3d-house-look-and-move`: looking and moving in the 3D house, with the mouse and the keys | T-5 of "A small 3D house" | `aside` |

Both start from an empty folder: the board makes it a new project, a git repository whose first commit is the rules a project with none is given ([`boards/littlewhale/rules/`](../../../boards/littlewhale/README.md)), as it does for a person's new project. The team works, as on a board, in a worktree on the ticket's own branch, cut from the story's. Both are one pure module of movement with its tests, of one kind and one size.

## Adding a problem

Take a development ticket of a reference entry of the Architect's workflow that depends on no other ticket (a ticket that depends on another needs that one's work, which a new project does not hold). Write `problems/<folder>/before.json` with the four entries above: the story it came from, the Architect's take, the design note the same run wrote on it, the ticket created under it with its title and its description as the entry's `output.md` gives it under its `Created` line, whole, and the story's advance. Write `problems/<folder>/problem.md` with a first line `# <its name>` and what the moment is, and add the problem to `set.json`'s `problems` with its side ([the structure](../../README.md#one-set)).
