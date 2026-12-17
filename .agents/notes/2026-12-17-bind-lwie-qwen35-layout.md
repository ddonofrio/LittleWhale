# Bind the LWIE Qwen3.5 layout

The [model binder](../../inference/src/qwen35.rs) identifies the first artifact’s tensors by name, shape and type. Fixtures cover the 24 recurrent and eight attention layers, directory order, and malformed tensor tables.
