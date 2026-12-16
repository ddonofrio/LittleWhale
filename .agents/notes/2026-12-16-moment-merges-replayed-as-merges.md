# A team's merge in a moment of a board is replayed as a merge

Five recorded moments of a board whose Developer, told by its creator, merged its story's branch into its task's branch by hand and resolved a conflict all stopped at that task's `merge-done`. The `work` entry held the merge's changes against its first parent, so the replay made an ordinary commit; the board's next update of the task then conflicted and was taken back, and the fast-forward the real board had done could not be done.

- [`web/problem-sets.mjs`](../../web/problem-sets.mjs): a `work` entry may give `merges`, the id of the ticket whose branch its commit merged in, or `base`; such an entry may leave out both `files` and `removed`.
- [`web/training-place.mjs`](../../web/training-place.mjs): `mergingOf` finds that branch as the board stands (a ticket that does not exist or has no branch yet stops the run, naming the entry), and `commitWork` makes the commit with `git merge -s ours --no-commit --no-ff`, which records that branch's tip as the second parent and keeps the head's files, then writes the entry's files over them, so git's merging decides nothing of the tree. A branch the folder already holds whole stops the run too. A Merger's commit on a merge ticket is made the same way.
- [`web/training-store.mjs`](../../web/training-store.mjs): the print covers `merges`; the problem's text says the commit is a merge of that branch.

The format is in [problem-sets/README.md](../../problem-sets/README.md#a-moment-of-a-board).
