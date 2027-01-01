# Lines scored where they were first generated, in the perplexity analysis

The looks at the lines of a program in `experiments/perplexity-signal/` scored a line in the whole write that holds it, where the model may only copy what it settled in its reasoning. White space was not scored, though indentation decides blocks in Python; nothing said which token held a line's doubt; and the reasoning before the write was never looked at.

- [`explorations.mjs`](../../experiments/perplexity-signal/analysis/explorations.mjs) gave `fault-line.mjs` and `rule-lines.mjs` three options: `--first-production` scores a line where the run first generated it, `--with-lead` counts the white space before it, and `--peaks` gives today's scoring with what the token of largest entropy was. Each also judges two more scores, the margin and the ratio. The choice of the lines did not change.
- [`reasoning-profile.mjs`](../../experiments/perplexity-signal/analysis/reasoning-profile.mjs) was added: the figures of the reasoning and of the call of the request that first writes the file whole, and failed against passed runs by each.
- `--until <run number>` kept those scripts and `file-profile.mjs` from reading later runs and their marks, because a batch was still being recorded.

All of it is exploration and gives no finding by itself. Without the new options every output stayed the same byte for byte, which tests hold by digests taken with the code before. What the fields mean is in the [analysis README](../../experiments/perplexity-signal/analysis/README.md#explorations-of-a-line).
