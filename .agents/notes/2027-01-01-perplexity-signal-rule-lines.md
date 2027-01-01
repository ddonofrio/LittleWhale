# The perplexity analysis looks at whole programs and at rules against habit

Two scripts were added to [the analysis](../../experiments/perplexity-signal/analysis/README.md) of `experiments/perplexity-signal/`, both for any task and neither with a verdict.

- [`file-profile.mjs`](../../experiments/perplexity-signal/analysis/file-profile.mjs) describes the doubt over the first whole write of a program: entropy and surprisal over all its tokens, over its lines of code and by class of token, and the five tokens it was least sure of, for each run and over the passed and the failed ones. The obvious programs were recorded to show what little doubt looks like, and no look gave these figures. Failed and passed runs are compared by the score that L6 already had.
- [`rule-lines.mjs`](../../experiments/perplexity-signal/analysis/rule-lines.mjs) asks whether the model is less sure in the lines that decide an invented rule of `zib` than in like lines of the same write, as T1 asks of the line of a fault. Every program enters, whether it passes or not, so a rule that was followed can be set beside one that was broken.

A program that fails without any invented rule was counted neither as breaking a rule nor as following it, because the check names no rule in that case. Below twenty programs a group got its programs' own areas and no mean.
