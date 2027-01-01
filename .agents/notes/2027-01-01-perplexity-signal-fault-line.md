# The perplexity analysis looks at the line of the fault

The analysis of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) gained two looks at single lines, T1 and T2, in `fault-line.mjs`. The looks at whole runs take an upper quantile over a long call, where a peak at a few tokens cannot be seen. An exploration of the recorded runs found such a peak on the lines that hold the fault of a failed game, and these looks judge it on runs recorded afterwards.

T1 compares a marked line with the unmarked lines of its own write that are of the same kind and a like length; T2 compares it with the most similar line of each game that passes. The unit is the game. A line is scored where the model first wrote it: a later write that copies the file holds almost no uncertainty.

- `code-lines.mjs` finds the whole writes of a run, their lines of code, the kind of each and how alike two are.
- `line-marks.mjs` checks and freezes the marks of one or two annotators, who follow `HOW-TO-MARK-LINES.md`. `events.mjs` shares its freeze through `writeFreeze` and `checkFreeze`.
- `verdictOfLook` of `looks.mjs` takes the number of events a look needs, since these count 20 games in place of 30 events.
- `first-call.mjs` also counts which tool names the thought before the first call holds. It is a rule on the text and gives no word.

Beside the looks, and never part of their word, stand the place of the line in its file, T1 by one class of tokens at a time, and the area over the lines of all games pooled, which can be set beside published work.

On 200 synthetic batches without an effect T1 came out visible in none and T2 in two.
