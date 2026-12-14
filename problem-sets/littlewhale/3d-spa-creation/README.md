# 3D SPA creation

The kind of work this set trains on: a single-page application that draws a small 3D world a person walks through with the mouse and the keyboard, opened with a double click.

Each problem arrives as a story in Refinement of the [Software development](../../../boards/littlewhale/software-development.json) board, so the agent it trains is the board's Architect: what is compared is its design note, its tickets with their dependencies, and its verdict.

| Problem | Side |
|---|---|
| `3d-building`: a 3D building of three floors, joined by stairs | `train` |
| `3d-house`: a small 3D house of a few rooms | `aside` |

Both start from an empty folder, and are of one kind and one size.

## Adding a problem

Write `problems/<folder>/problem.md` with a first line `# <title>` and a story of the same kind and about the same size: one 3D place, how the person moves through it, and that the page opens with a double click with no server. Add it to `set.json`'s `problems` with its side; a problem that starts from files puts them in `problems/<folder>/folder/` ([the structure](../../README.md#one-set)).
