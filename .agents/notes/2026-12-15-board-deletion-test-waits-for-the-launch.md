# The board-deletion test waits for the launch, not for 20 ms

The test "a board is not deleted while a launch is being prepared" gave the pump 20 ms to reach the worktree it holds open, and the deletion 20 ms to arrive. On a busy machine the pump had not got there, the board had no launch under way, and the deletion answered 200 instead of 409: it failed three times running while two test suites and a training shared the machine, and passed alone.

- [`web/tests/board-pump.test.mjs`](../../web/tests/board-pump.test.mjs): the test waits until the pass has asked for the worktree, and until the deletion has reached the server, before it lets the worktree open. What it asserts is unchanged.

`npm test`: 3112 of 3112, with another suite running beside it.
