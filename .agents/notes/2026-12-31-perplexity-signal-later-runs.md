# A batch of the token-uncertainty experiment can begin at a later run

`--first-run` was added to the launcher of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md). A run's number is its seed, and every batch began at run 1, so a second batch in a new folder repeated the seeds of the first. With nearly the same prompt and the same seed the sampler draws nearly the same reply, and the runs of the two batches would not have been independent. A batch that extends an earlier one now names its first run, such as `--first-run 31 --runs 70`, and its runs keep their numbers in the folder names, the manifest and the seeds.

A command is now judged by its own runs: it ends well when each of them ended with an answer, whatever other runs the folder holds.
