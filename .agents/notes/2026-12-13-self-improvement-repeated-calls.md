# Self-Improvement's specialists are not cut off for repeating a call

A QA Tester read the same lines of a file three times at the start of its turn. Under the LittleWhale preset the second skipped repeat asks for the final answer (`repeatForceFinalAfter` 2 of [repeated-calls](../../engine/features/repeated-calls/README.md)), and the next request is the step limit's final pass, with tools off. Cut off at step 11 of its 100, the model answered with one more tool call written as text, which is no verdict, and the cycle was lost.

The [Self-Improvement harness](../../harnesses/littlewhale/self-improvement/self-improvement.json) now sets `repeatForceFinalAfter` to no limit: a repeated call is still skipped with its notice, but the specialist goes on, and its own step limit bounds it. [`catalog.test.mjs`](../../web/tests/catalog.test.mjs) lists the value among the harness's changes from the preset.

Left for later: an answer to a final pass that is nothing but a tool call written as text is taken as the turn's answer, in any harness.
