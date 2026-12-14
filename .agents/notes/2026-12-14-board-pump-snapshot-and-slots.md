# The board's pump: one rule for the attention snapshot, and several calls at once

The pump ([`web/board-pump.mjs`](../../web/board-pump.mjs)) was changed in three ways.

- **The attention snapshot is one rule.** Before, the pump saved a team's context only on the tickets it created (found by counting ids) and on its worked ticket in three named situations: it asked, it waits for a review, or it broke the ticket down. It never saved one for a creator. So QA, the designer, a creator's second review and a returned story all started from nothing. Now `savedOn` saves a call's context in two places:
  - on every ticket the rules record as created in that call (`createdIn`);
  - on the ticket it worked, when the call handed it over: a verdict that takes the ticket from the team, or an end with the ticket waiting for tickets the call created;
  - on every other open ticket the call handed over, such as a holder's ask on the ticket it holds while it works another (`handed`). The pump writes these down from the board's events while the call runs: an act of the call's team whose first event's ticket it moved or reassigned. No two calls share a team, so the team names the call. A call that handed a ticket over gave a verdict, and no attempt is counted for it.

  Whenever such a ticket comes back to the team, `launch` resumes it on a branch of that context. A call that hands nothing over saves nothing, and saving overwrites, so the latest hand-over wins. A merge ticket the pump makes after an approval gets the approving call's context (`saveContext`). Saving on a closed ticket lets the next peer-review round carry the reviewer's context.
- **Several calls at once.** The pump runs as many calls as `settings.concurrency` allows.
  - `data.running` is a map by run id. Stop, rejudge, finish, the tools' `uncommitted`, deletion and the status (`running: [...]`, `setup: [...]`) all work per call.
  - Two calls never share a team, a ticket or a folder. The rules leave out an item whose team or ticket has a run; the pump leaves out an item whose folder a call works in. It checks the folder both before making the item's place (`foldersFor`) and after.
  - A fast-forward into the directory's branch, or into a task's branch in its worktree, waits while a call works in that folder.
  - A temporary failure is its team's (`waits`, by actor): that team's items wait, with the doubling count kept for the team, and the other teams' items take the free slots. Only the team's own next end with a verdict or an attempt starts its count again. The board-wide wait (`waiting`) is only for the pump failing to prepare a call, and its count starts again once a look goes through. The status shows the board's wait, else the team wait that ends first.
  - The number of slots is read from `settings.concurrency`, which every board has.
  - A setup command runs outside the board's queue and holds its call's slot (`starting`), so the end of another call is handled meanwhile.
  - A run adopted after a restart takes its folder from its environment.
- **Order and acts.** The pump takes the rules' queue in its order and adds no order and no limit of its own. Every act it makes for a call carries the call's run: `call`, `snapshot` and `attempt`. The `take` comes before the run exists, so it carries none.

Tests:

- [`web/tests/board-pump-snapshots.test.mjs`](../../web/tests/board-pump-snapshots.test.mjs) is new. It holds a table of 21 rows, each a way a ticket leaves a team crossed with a way it comes back, for a team that worked it and one that created it. Each row asserts `resumed`, the session of the call that let the ticket go, and the message's second line. The row added in review is a holder that asks about its story in a call on another ticket. Three more tests cover the second hand-over, a call that hands nothing over, and siblings. Against the pump before this change, 11 of the 23 failed.
- [`web/tests/board-pump.test.mjs`](../../web/tests/board-pump.test.mjs) gained 17 tests of several calls at once, among them a temporary failure while another call runs, and a merge into a task's worktree while a call works there. Its ordered tests now set one call at a time, and a team's acts in it carry its run, as the tools' do. Rows that were fresh and are now resumed were changed to resumed.
