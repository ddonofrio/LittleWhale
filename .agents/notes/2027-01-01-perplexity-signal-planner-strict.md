# The perplexity experiment expects the planner's tools strict

LittleWhale had begun to [declare the tools of requests made beside an agent's loop strict](2027-01-01-side-requests-declare-tools-strict.md), the planner's among them. [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) still said and tested that the planner's are not, and chain A of the launcher's end-to-end test failed on `set_goal`.

- [Chain A](../../experiments/perplexity-signal/launcher/chains.e2e.mjs) now asserted that every tool of every request is declared strict, whoever makes the request.
- The [runbook](../../experiments/perplexity-signal/RUNBOOK.md) and the [analysis README](../../experiments/perplexity-signal/analysis/README.md#strict-tools-and-runs-left-out) gave the plain call of `strict-runs.mjs` for a batch recorded from 1ffb2708 on. `--aside planner` stayed, for a batch recorded with an earlier LittleWhale, whose planner declared none of its tools strict.

What `strict-runs.mjs` does was not changed.
