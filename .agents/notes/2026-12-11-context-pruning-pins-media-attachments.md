# Add tool-result pruning, argument receipts, instruction pins, images, and attachments to the engine

Added five context features under `engine/features/`:

- [tool-result-pruning](../../engine/features/tool-result-pruning/README.md) shrinks old tool results in place, to their head and tail (DeepSeek Harness) or cleared (Kilo Code), before a compaction, after one, or at each turn's end, and for a request over the size limit.
- [tool-argument-elision](../../engine/features/tool-argument-elision/README.md) sends the large arguments of calls that already ran as Unsloth Studio's receipts once the context fills, and refuses a call that copies one.
- [instruction-pins](../../engine/features/instruction-pins/README.md) keeps the user's latest instructions through rolling drops, middle-out, and summaries.
- [media-in-context](../../engine/features/media-in-context/README.md) places the images tools return, caps the images kept, strips old ones after a compaction, handles models that cannot see, and mounts DeepSeek Harness's image offload.
- [attachments-in-context](../../engine/features/attachments-in-context/README.md) saves files and long pastes given with a message and delivers them inline, with their path, or as the path alone, cutting those too long for the window.

Seams added to the compaction features: compaction-triggers asks these features to free context first (`RELIEFS`, `beforeCompaction`, `afterCompaction`) and compacts a request over the size limit when pruning frees nothing; compaction-strategy passes the budget and the entering messages to `littlewhalePins.protects`, and middle-out never clips a protected node; summary-compaction ends a summary with the pins' kept text; token-budget prices an offloaded image as its placeholder line.

`node.send` takes `files: [{ name, text }]` ([api.md](../../engine/docs/api.md), [host/attachments.mjs](../../engine/host/attachments.mjs)), each sent as an `<attachment>` text block.
