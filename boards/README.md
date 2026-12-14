# Boards

Kanban boards that come with LittleWhale, shown in the **Kanban** view before the user's own. The user's own boards are kept in `~/.littlewhale/boards.json`; these are predefined, read-only in the view, and can be duplicated into the user's own. The server reads them through `readBuiltins("boards")` ([`web/builtins.mjs`](../web/builtins.mjs)).

```
boards/
  littlewhale/              LittleWhale's own boards, and the rules a project with none of its own is given
    <name>.json
    rules/
```

| Folder | What it holds |
|---|---|
| [`littlewhale/`](littlewhale/README.md) | The Software development and Self-Improvement boards, who does what on their teams, the harness those teams share, and the rules a board writes into a project with none. Go there to change a board, its teams' roles, or those rules. |

Each file holds one board in the shape the API takes, with a fixed `id` of its own; a board's shape and rules are those of [`web/public/board.js`](../web/public/board.js). A board's teams are workflows of [`workflows/littlewhale/`](../workflows/README.md), named by id on its actors.

## Adding one

A board and its rules are designed by [the maxims LittleWhale is built by](../docs/maxims.md): read them before you write one.

1. Write the board as a JSON file in `littlewhale/`, with the columns, actors, and settings [`web/public/board.js`](../web/public/board.js) accepts, and each team actor's `workflowId` set to a predefined workflow.
2. Give it the next fixed id, `1e0a0240-0000-4000-8000-0000000000NN`, as [`littlewhale/README.md`](littlewhale/README.md#ids) says.
3. Add it to [`web/tests/catalog.test.mjs`](../web/tests/catalog.test.mjs): its test "the predefined boards are Software development and Self-Improvement" lists the boards by name and checks each one's actors, columns, and settings, and every id must differ from every other predefined item's.
4. Describe it in [`littlewhale/README.md`](littlewhale/README.md#the-two-boards) and in the user guide's [Kanban boards](../docs/boards.md).
