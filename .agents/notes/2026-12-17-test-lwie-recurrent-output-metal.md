# Add a native-shape recurrent output fixture

[The standalone fixture](../../inference/tests/delta_output_metal.swift) exercised the shader's launch geometry, binding order and cross-lane RMS reduction without depending on the GGUF or the Rust host. It specified expected outputs for the first and last heads and checked every output slot. GPU execution remained a separate verification step.
