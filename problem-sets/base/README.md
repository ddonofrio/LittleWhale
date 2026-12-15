# The base structure of a problem set

Copy this folder to `~/.littlewhale/problem-sets/<a folder name>/` and fill it; what each field means is in [the problem sets' README](../README.md#one-set).

1. In `set.json`, replace the example's `name` and `kind` with your set's, and keep `"arrives": { "on": "message" }` unless your problems arrive on a board.
2. Rename `problems/example/` to your first problem's folder, and write its `problem.md`: a first line `# <title>`, then the text.
3. The files a problem starts from go in `problems/<folder>/folder/`. The example has none, so it starts from an empty folder.
   A problem that arrives on a board under other tickets, such as a task under its story, lists them in `problems/<folder>/above.json`, the topmost first, each with its type, title, text and notes ([the tickets above](../README.md#the-tickets-above-a-problems-own)). The example has none.
4. Add a folder and an entry in `set.json`'s `problems` for each further problem, and keep at least one `aside`, of the same kind and size as those trained on: it shows whether a gain holds beyond them.
5. Delete this README from your copy: a set needs only `set.json` and `problems/`.
