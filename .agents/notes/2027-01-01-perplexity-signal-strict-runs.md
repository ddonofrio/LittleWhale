# The perplexity analysis tells the runs with strict tools apart

LittleWhale had begun to [declare its tools strict](2027-01-01-tools-declared-strict.md), and to go on without once a server refuses them, so a batch recorded with strict tools could hold runs, or parts of runs, without. Two things were added to [the analysis](../../experiments/perplexity-signal/analysis/README.md#strict-tools-and-runs-left-out) of `experiments/perplexity-signal/`:

- [`strict-runs.mjs`](../../experiments/perplexity-signal/analysis/strict-runs.mjs) reads from the recorded requests and the statuses of their replies which runs had strict tools throughout, and writes the list of the others.
- The looks took `--leave-out <file>`, which drops those runs before anything is counted and names them in the output.

A dry run showed that LittleWhale does not declare the tools of its planner strict, so that no run that reaches the planner would have counted as strict. The option `--aside planner` was added for that; without it the rule stayed the plain one, every request that offers tools.

Chain A of the launcher's end-to-end test still asserted that LittleWhale declares no tool strict, and had failed since that change. It now asserts that every tool of an agent is strict and that the planner's are not. The [runbook](../../experiments/perplexity-signal/RUNBOOK.md) got the steps from a recorded batch of any task to its figures, and those for a batch with strict tools.
