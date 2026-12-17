# Wire the LWIE recurrent dispatch sequence

[The Rust sequence](../../inference/src/recurrent_dispatch.rs) connects packed projections, convolution, gate preparation, recurrent update, output gating and final projection through the shared encoder contract. The recording fixture covers five ring positions, stable buffer bindings, launch geometry and failed submissions. Native execution remains pending.
