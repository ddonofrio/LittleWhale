# Two corrections to how the perplexity analysis reads other tasks

Two points of [the analysis of the other tasks](2027-01-01-perplexity-signal-lines-of-other-tasks.md) in `experiments/perplexity-signal/` were corrected before any batch of those tasks was read.

- A statement of C, C++ or Rust that begins with `*`, such as `*slot = value;`, had counted as a comment line and was not scored. In every language but Pong's, a leading `*` now made a comment only with white space, `/` or the end of the line after it ([`languages.mjs`](../../experiments/perplexity-signal/analysis/languages.mjs)).
- The number of programs that `fault-line.mjs --explore` expects by chance had supposed one event line in each program, which was too low with several, as `--machine` gives. It became the figure of the ordinary output, which counts every event line, and the field `share_of_lines` was removed.

The outputs for Pong stayed the same, byte for byte.
