# A reply that fills the window is compacted for and asked for again

A model that wrote until the window was full, in the middle of an answer or of a tool call, ended the turn `max-tokens`; only a cut thought was recovered. A long unattended run with no reply limit, such as [Mini Coder's](2026-12-22-mini-coder-without-limits.md), ended there.

[output-cut-recovery](../../engine/features/output-cut-recovery/README.md) now recovers it, in every harness whose `lengthContinuations` is not 0 and which compacts automatically: the agent's context is compacted as far as its strategy can, and the model is asked again in the same step. An answer goes on from where it was; a cut tool call never runs and is left out of the context, and the model is told so and asked to make it again, in parts when it is long; a thought is retried as before. No option was added: the ones that bound continuations and compactions bound this. A reply cut again after a compaction that left the prompt no smaller is left cut, so nothing loops, and a prompt that cannot fit goes by `whenContextCannotFit`.

The step is asked for again through the loop's own retry, as after a provider's overflow, and not inside the request as other continuations are: a cut tool call had already streamed, so only the loop can leave it out of the reply, and the request is built anew from the compacted context.

The window is told from a cap by the usage. Splash, asked with a small `max_tokens`, answers `length` with the prompt's and the reply's tokens; its source gives a request without one the rest of the window as its limit and the same finish reason, so the two sum to the window when it fills. [output-token-cap](../../engine/features/output-token-cap/README.md) also says now when its cap was only the room left in the window.

Of what [Mini Coder's entry](2026-12-22-mini-coder-without-limits.md) left for later, the double subtraction of `elideToolArguments` and a provider refusing a prompt the engine measures as small remain.
