# Chain the LWIE hidden-vector forward pass

[The token schedule](../../inference/src/forward.rs) orders the recurrent and attention mixers, residual norms and dense FFN through all 32 layers. It fuses the outgoing FFN residual with the next layer's input norm, including the final output norm for the last layer. The recording fixture covers two positions. No Rust or Metal execution occurred.
