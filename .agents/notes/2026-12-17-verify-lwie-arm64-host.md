# Verify the LWIE Apple Silicon host build

The real Rust build found a missing Q8_0 test import and missing Foundation symbols in the native executable. The bridge now links Foundation and uses a deployment target matching Rust's Apple Silicon default. The native CLI starts with `--help`. The opt-in tokenizer test reads only the installed GGUF directory and tokenizer metadata and checks the raw first input ID. Metal pipelines and model inference remain untested.
