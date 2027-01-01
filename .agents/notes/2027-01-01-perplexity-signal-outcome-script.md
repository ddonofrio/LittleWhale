# The script that decides the outcome of a run joined the token-uncertainty experiment

[`experiments/perplexity-signal/outcomes/`](../../experiments/perplexity-signal/outcomes/README.md) now holds `check-game.mjs`: it opens a run's `pong.html` in a headless browser, plays it, and answers the six items of the checklist with `yes`, `no` or `unknown`. Its lines are the outcomes file that the looks at whole runs read.

The script was written on the machine that recorded the batches, while they were recorded, and frozen before any value was read. The file here is that version byte for byte, and a test holds its digest. It takes the folder of `playwright-core` and the Chrome program as arguments, so the repository gained no package; its other tests play two small games and run only when both are given.

It is kept frozen because the outcomes of a batch are comparable only when one version decided them all. What it cannot see is in its README: games not drawn on a 2D canvas, and games that pass the six items and are still wrong.
