# The perplexity analysis reads the lines of the other tasks

The analysis of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/analysis/README.md) looked for `pong.html` and read JavaScript inside a page, so the runs of the sixteen tasks added [earlier](2027-01-01-perplexity-signal-tasks.md) could not be looked at. `whole-runs.mjs`, `fault-line.mjs`, `line-marks.mjs`, `signals.mjs` and `blind-bundle.mjs` took `--task <code>`, Pong unless given, and refused a batch whose manifest names another task.

- [`languages.mjs`](../../experiments/perplexity-signal/analysis/languages.mjs) was added with what the analysis knows of each language: comments, the kinds of a statement, keywords, string literals. The entry of Pong is what it was, and every output for Pong stayed the same byte for byte.
- A write of another task counts by the file's own name. Pong's rule, that the path ends in the name, would have taken a `test_zib.py` for the program.
- The marks of a task with rules against habit got a second file for every run, with the lines that decide each rule, and [the annotators' instructions](../../experiments/perplexity-signal/analysis/HOW-TO-MARK-LINES.md) say how to choose them. `blind-bundle.mjs --outcomes` makes the folder that they are given.
- `fault-line.mjs --machine` takes the lines that a compiler or the thread sanitizer named, and `--explore` gives what can be read of fewer than twenty programs without giving them a word.

The comparison with the lines of a rule, and the figures of a whole program, were left for the next change.
