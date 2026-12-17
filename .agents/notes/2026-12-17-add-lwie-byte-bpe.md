# Add the LWIE byte-BPE core

The [Rust tokenizer core](../../inference/src/bpe.rs) gained ordered byte-BPE merging for pre-tokenized pieces and raw byte decoding. Unicode segmentation remains separate.
