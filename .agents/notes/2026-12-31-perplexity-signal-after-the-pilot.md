# Two corrections to the analysis of the token-uncertainty experiment, after its pilot

The first three recorded runs of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) ended in about three minutes each, where up to two hours had been allowed. They became a pilot, and a batch of 30 runs follows. Two parts of [the analysis](../../experiments/perplexity-signal/analysis/README.md) were written for three long runs and were corrected before the values of the larger batch were opened.

The check that compares a token as it was written with the same token read again matched the two by position. OmniCoder writes some text as one token, such as `=file`, that the chat template and the tokenizer give back as two when the reply is read in the next request. From that token on every position was one off, and the check counted 81 to 88 % of the tokens of the pilot as different, although the values before that token agreed within 0.0001 nats. `pairsOf` in `soundness.mjs` now matches the two sides by the bytes they cover, from the position where the reply begins, so a shift of every position is still found. The parameters and their limits are as they were.

The rule that a visible signal has the same direction in at least two of the three runs has no meaning for 30 short runs, most of which hold a few events or none. `groupsOf` in `looks.mjs` keeps the rule for up to three runs and, for more, judges three groups of consecutive runs. Each signal has its area per group in `by_group`; `by_run` stays for information.

Both changes were made after the pilot's soundness figures had been seen and before any marking existed or any value was set against an event.
