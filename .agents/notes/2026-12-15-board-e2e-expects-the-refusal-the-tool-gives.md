# The board's end-to-end test expects the refusal the tool gives

`ticket_finish` answers a verdict it does not take by naming the value it was given: `verdict "reject" is not one of advance, return, approve, reopen, cancel; to ask the ticket's creator, call ticket_ask.` The end-to-end test that runs a story through every team still expected the sentence from before the refusals named the wrong value, so it failed since that change; the whole end-to-end suite had not been run after it.

- [`web/tests/e2e/board.e2e.mjs`](../../web/tests/e2e/board.e2e.mjs): `NO_REJECT` is the tool's sentence. The file passes alone, 3 of 3.

The whole end-to-end suite on this state: 1568 tests, 1477 pass, 87 skipped, and besides this one the three git tests of the os-sandbox feature, which fail where the suite itself runs inside a sandbox that hides the person's git configuration.
