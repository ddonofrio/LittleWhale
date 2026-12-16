# A moment of a board lists every call, a creator's included

Replaying real moments on a scratch board stopped at a `merge-done` that had worked on the board. Before a creator's call on a task that came back to it, the board brings the task's work up to date with the branch above it (board-pump.mjs `placeOf`, `refresh`), merging in what other tasks had merged meanwhile; that merge is what let the later fast-forward through. A take makes its call's place in the replay, but a creator's call has no take and no act at its start, so its place, and the merge, were never made.

- [`web/problem-sets.mjs`](../../web/problem-sets.mjs) reads a second entry that is not a board act, `called` (`type`, `actor`, `ticket`): the board called the team that created a ticket on it, back with it.
- [`web/training-place.mjs`](../../web/training-place.mjs) `replay`: a `called` must be the queue's `review` item for that team and ticket; its place is made by the pump's own `placeOf`, as a take's is, and a folder made for a call alone is closed when the call ends, as the pump's `finish` closes it. The list's calls now end, besides at a verdict or attempt, at another call of the same team (a team has one call at a time) and once their ticket moved under them (the pump's `gaveVerdict`): a creator whose ticket the person reopened during its call is no longer busy for ever.

A team's own merge commit arrives in a `work` entry as an ordinary commit, without its second parent. Nothing of the board's own acts depends on that parent but a later `merge-done` fast-forward of that branch, and the board's update before each take and creator's call (now replayed) restores it, so nothing was built for it.

The format and the example are in [problem-sets/README.md](../../problem-sets/README.md#a-moment-of-a-board).
