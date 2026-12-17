# Add the LWIE first-token console

[The console](../../inference/src/bin/lwie.rs) accepts raw single-word input or pinned IDs and prints the first greedy result with its bytes. It intentionally does not approximate the full Qwen pre-tokenizer or chat template. The host command, real model and Rust tests have not run yet.
