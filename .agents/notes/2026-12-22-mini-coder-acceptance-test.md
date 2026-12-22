# Mini Coder's acceptance test on a real model

Mini Coder was covered only on the scripted model, which plays the answers and so says nothing of whether a small model can do the work. Issue 31 requires a real one, from User View to a game played in the preview.

- [`mini-coder-acceptance.mjs`](../../web/tests/e2e/mini-coder-acceptance.mjs) goes through the issue's scenario in Chrome, on a temporary profile, and keeps the outcome of each check, so that a run that goes wrong still ends in a report. [`mini-coder-acceptance.e2e.mjs`](../../web/tests/e2e/mini-coder-acceptance.e2e.mjs) runs it live on `qwen/qwen3.5-9b`, with the key the other live tests use, and on the scripted model with a good team, a poor one, and one that stalls.
- [`play-probe.mjs`](../../web/tests/e2e/play-probe.mjs) tells whether a game nobody has seen answers the keyboard: it compares pictures of it across equal waits with and without a key, so that a piece falling by itself does not count.
- [`mini-coder-report.mjs`](../../web/tests/e2e/mini-coder-report.mjs) makes the tuning report from the run's trace: what each agent thought and called, what failed and why, and the tokens and context of each.
- `liveTest` ([`live.mjs`](../../engine/testing/live.mjs)) takes the number of tries: this test makes one, since a run is long and each has a report to read.

The command and what it needs are in [web/DEVELOPMENT.md](../../web/DEVELOPMENT.md#mini-coder-on-a-real-model).

Left for later: the live test had not been run when this was written, for want of a key, of network access to OpenRouter, and of an OS sandbox where it was developed.
