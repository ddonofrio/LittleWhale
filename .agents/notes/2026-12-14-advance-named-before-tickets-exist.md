# The first message names advance before the tickets exist

The first run of the first training showed a fault in what a board tells a team. The message's "How you finish" listed the verdicts open as the ticket stood when the call was launched. For the team that designs a story, the story has no tickets under it at that moment, so the rules keep `advance` closed until it creates them, and the message listed `return` alone. The reference model, doing the Architect's job, created fifteen tickets and then closed the story with `return`, which sent it back to Backlog; it wrote that `return` was "the only verdict this call allowed".

The message now lists `advance` for a team that creates tickets when the only thing that keeps it closed is that no ticket is under the ticket yet: "`advance`, once you have created the tickets under T-1: it goes on to the next step and waits for them." Once a ticket is under it, `advance` reads as any other verdict. The rule itself did not change.

- [`web/board-messages.mjs`](../../web/board-messages.mjs): `finishText`, `MESSAGE_TEXT.advanceAfterCreating`.
- [`web/tests/board-messages.test.mjs`](../../web/tests/board-messages.test.mjs): "a team that creates tickets is told that advance opens once it has created them", seen failing with the message the model received.
- [`web/README.md`](../../web/README.md): the sentence on the first message.
