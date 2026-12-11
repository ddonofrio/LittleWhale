# Add the engine's handling of replies that do not end well

Four engine features were added for a model's output that is cut, empty, filtered, or must be structured:

- [output-token-cap](../../engine/features/output-token-cap/README.md) sets each reply's `max_tokens` through a new gateway request field, `maxTokens`, from the option, the model's limit, and the room token-budget reports, in place of DeepSeek Harness's adapter limit.
- [output-cut-recovery](../../engine/features/output-cut-recovery/README.md) retries a cut thought with thinking off and continues a cut answer by prefill or by a message, inside the step, as Unsloth Studio does; what is left cut ends `max-tokens` with Kilo Code's warnings.
- [abnormal-finish](../../engine/features/abnormal-finish/README.md) retries empty replies with their own counter, shows or retries a reply that only thought, and ends a filtered reply with an error.
- [structured-output](../../engine/features/structured-output/README.md) makes the lead's answer JSON under a schema, through DeepSeek Harness's `structured_output` tool or the server's JSON mode.

Shared modules gained small additions: the gateway's `maxTokens` request field, compile's feature `tools` contribution (a feature's own tool on an agent's surface), and the host's answer taking a feature's recorded error text.
