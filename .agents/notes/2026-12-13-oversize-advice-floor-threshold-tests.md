# Test where oversizeAdvice starts blaming the newest part

`oversizeAdvice` ([`rules.mjs`](../../engine/features/compaction-limits-and-refusals/rules.mjs)) chooses the advice a user reads when a prompt cannot fit. Its rule, taken from Unsloth Studio, subtracts the shared prompt (the system prompt and the tools) from the newest part and from what no drop removes, and blames the part when it reaches 0.66 of the rest. No unit test noticed when the subtraction was taken out or the threshold moved.

[`rules.test.mjs`](../../engine/features/compaction-limits-and-refusals/rules.test.mjs) gained one test, "the newest part is blamed only when it reaches 0.66 of the rest, once the shared prompt is subtracted from both": a part of 70 tokens with 100 irreducible and 10 shared is blamed (60 of 90), one of 69 is not (59 of 90), and a part of 2050 with 100 shared in a window of 2000 still counts as fitting alone. The test fails when the subtraction is removed or applied to one side, when the threshold becomes 0.5 or 0.67, and when "fits alone" is measured with the shared prompt included.

The test came from pull request 2 of the first [Self-Improvement](../../docs/self-improvement.md) run, which proposed four tests; its review kept this one, added the last assertion, and dropped the other three, which passed with the code they named taken out or repeated an existing assertion.
