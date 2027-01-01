# The perplexity experiment decides the runs of its other tasks

The runs of the sixteen tasks that [an earlier change](2027-01-01-perplexity-signal-tasks.md) added had nothing to say whether their program works. [`outcomes/check-task.mjs`](../../experiments/perplexity-signal/outcomes/README.md) was added: it reads the task of each run of a batch, builds and runs the file the run left, in a temporary copy and under time limits, and prints one line per run in the form of the outcomes file that the analysis reads. Pong keeps `check-game.mjs`, which was not touched.

- The small programs are built and run as their language asks, and their output is compared with the expected text.
- `zib` is run on 24 hidden programs, whose expected outputs come from a reference interpreter written from the prompt alone. A test replaces each invented rule by the usual convention and shows that each program depends on the rules it is tagged with and on no other, so that a failed rule is named with reason.
- `bqueue` is compiled with a hidden test program under the thread sanitizer, and each of seven cases runs as a process of its own, which is ended at its limit. The lines that compiler errors and sanitizer reports name are kept as `machine_lines`, a second set of marks beside the annotators'.

A run whose language has no tools on the machine, or whose queue passed every case where no sanitizer could run, is undecided rather than passed or failed. The sanitizer was tried with g++ on Linux; the forms of Apple's clang are covered by a test on a text written by hand, and were left to be seen on the Mac.
