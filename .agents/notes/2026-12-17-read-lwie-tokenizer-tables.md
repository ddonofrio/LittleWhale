# Read embedded LWIE tokenizer tables

The [GGUF reader](../../inference/src/gguf.rs) gained bounded extraction of the Qwen byte-BPE vocabulary, token types, merges and EOS ID. It does not encode text or load weights.
