# The launcher of the perplexity experiment can choose LittleWhale's strict tools

Mini Coder's harness declares its tools strict under `adaptive`, and the launcher of [`experiments/perplexity-signal/`](../../experiments/perplexity-signal/README.md) had no way to record a batch without. It gained `--strict-tools <adaptive|on|off>`, also taken from the `--config` file; another value is refused.

- With the option, [`littlewhale.mjs`](../../experiments/perplexity-signal/launcher/littlewhale.mjs) started the workflow on a copy of its harness whose option `strictTools` of the [strict-tools feature](../../engine/features/strict-tools/README.md) has the value given, made over the HTTP API in the same copy that tells the agents about the thought. The launcher stops the run when LittleWhale did not keep the value.
- The value is in the manifest as `settings.strictTools`, so a begun batch refuses another. Without the option the setting is left out altogether: nothing is set, and the settings of a batch begun before stayed the same.
- Chain A gained a run with `off`, in which no tool of any request, the planner's included, carries `strict`.
- The [runbook](../../experiments/perplexity-signal/RUNBOOK.md) records the tasks other than Pong with `--strict-tools off`.

`--strict`, with which the recording proxy declares the tools strict itself, was not changed.
