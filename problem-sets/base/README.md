# The base structure of a problem set

Copy this folder to `~/.littlewhale/problem-sets/<a folder name>/` and fill it; what each field means is in [the problem sets' README](../README.md#one-set).

1. In `set.json`, replace the example's `name` and `kind` with your set's, and keep `"arrives": { "on": "message" }` unless your problems arrive on a board.
2. Rename `problems/example/` to your first problem's folder, and write its `problem.md`: a first line `# <title>`, then the text.
3. The files a problem starts from go in `problems/<folder>/folder/`. The example has none, so it starts from an empty folder.
   On a board, a problem is a ticket, as the example would be with `"arrives": { "on": "board", "board": "<board id>", "column": "<column role>", "type": "<ticket type>" }`, or a moment of the board: a team called on what other teams made, such as a peer review of a change. A moment lists what happened on the board before the team is called in `problems/<folder>/before.json`, the board's own acts in order, and the files of each commit it holds in a folder beside it, such as `work/1/`:

   ```json
   [
     { "type": "create", "actor": "human", "ticketType": "story", "title": "A house", "description": "A house to walk through.", "column": "refinement" },
     { "type": "take", "actor": "architect", "ticket": "T-1" }
   ]
   ```

   `problem.md` is then its name and what the moment is, and `set.json`'s `arrives` names only the board when every problem is a moment ([A moment of a board](../README.md#a-moment-of-a-board)). The example is a message, with neither.
4. Add a folder and an entry in `set.json`'s `problems` for each further problem, and keep at least one `aside`, of the same kind and size as those trained on: it shows whether a gain holds beyond them.
5. Delete this README from your copy: a set needs only `set.json` and `problems/`.
