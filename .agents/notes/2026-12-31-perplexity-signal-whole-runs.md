# A sixth look of the token-uncertainty experiment, at whole runs

`whole-runs.mjs` was added to [the analysis](../../experiments/perplexity-signal/analysis/README.md) of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md). The pilot showed that a run of Mini Coder writing Pong is short: the Builder writes the whole game in one call, and no agent tests it. One game of three could not be played. The five looks of the procedure need events that two annotators mark inside the replies. This one needs none: a script decides in a browser, by the procedure's checklist, whether each game works, and the look asks whether the uncertainty of the tokens of the call that wrote the file tells the failed games from the working ones.

It reads several batches as one, so a batch that extends another keeps its run numbers (`--first-run`). It reports the number of tokens of the call beside the two signals as a baseline: a longer file has more places to go wrong, and an uncertainty that tells no more than the length does is not a signal. The baseline never takes part in the verdict. The thresholds are those of the other looks. A run whose scored tokens hold an impossible value is left out, and the digest of each outcomes file is written beside the result.

The look was fixed in the procedure before any value of the batches it reads was opened.
