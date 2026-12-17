# Add a scalar Q8_0 reference for LWIE

The [Q8_0 row reference](../../inference/src/q8.rs) decodes exact GGML blocks and computes a scalar dot product. Its synthetic fixtures cover signed weights, per-block scaling, partial rows and invalid scales. It provides an independent correctness reference for packed Metal kernels without committing the runtime to a dequantized weight layout.
