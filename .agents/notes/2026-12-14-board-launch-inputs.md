# What the pump launches a team with, as one function

Agent training wakes a board's team on a scratch board, and must send the team the very message the board would. [`web/board-pump.mjs`](../../web/board-pump.mjs) gained `launchInputs(board, state, item, { place, records, fresh, ticket, runs })`, exported: for an item of the board's queue, the body the pump gives the runs API's `launch` (the workflow, the run's name, its log group and environment, the board link with its start, the first message and its context, and the session it resumes when the ticket keeps the team's saved context and the call does not start fresh). It reads and changes nothing; `state` is the state the call starts on, after the take for a `take`.

- **The pump calls it.** Its `launch` takes the ticket, then launches with what `launchInputs` answers; the reads it made inline (the saved context's node, the ticket, its parent, story and children, a reopen, earlier calls, the places) moved into the function unchanged, with the helpers they used moved out of the pump's closure.
- **One order changed, nothing a run sees.** The saved context is now read from the state after the take, which leaves a ticket's saved contexts and type as they were, so the session found is the same; its run is looked up after the take rather than before.

Tests in [`web/tests/board-pump.test.mjs`](../../web/tests/board-pump.test.mjs): the pump's launch and `launchInputs` are equal for the same item, fresh and resumed on a saved context.
