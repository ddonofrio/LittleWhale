# Add exact multi-position projections to LWIE

A speculative step pays only if one pass over the weights computes several positions for little more than one. The opt-in `speculative` Cargo feature now adds [multi-position Q8_0 projections](../../inference/src/spec_q8.metal) for the four resident layouts of the validated build (row blocks, `split-ffn` gate/up with SiLU, `ffn-down-tile`, `vocab-prune` planes), instantiated for 2, 4, 8 and 16 positions from the [shape table](../../inference/src/spec_q8.rs). It refuses `batch-verify` at compile time. The default build and the other features are unchanged.

Before that, the pipeline index became checkable: `entry(Kernel)` names each kernel's Metal entry point, and a test checks, for every kernel of the feature combination, that `pipeline_index` resolves to the pipeline of that entry. The new pipelines are one group appended after all older entries, which count from the table length without it.

## Exactness

Every column equals the single-position kernel's output bit for bit, for every projection tensor of all 32 layers and the vocabulary, at every width, over four sets of random activations (amplitudes 2, 2, 0.05 and 30): 153,845,760 values, no difference. The kernels keep the single-position lane mapping and FMA order and use explicit `fma`. No function had to be shared with the single-position kernels, but the gate/up epilogue had to keep their shape (two `simd_sum`, then SiLU on one lane): with the reductions hoisted out of it, fast-math compiled the SiLU differently and 3,828 of 24,576 values differed in one layer.

## Measurement

GPU time of one command buffer holding all 32 layers' real tensors plus the full vocabulary, with the engine's barriers; 9 timed runs after 2 warm-ups, order of the passes rotated and reversed between rounds; AC power; no other inference process. Today's kernels for one position: 29.96 ms (min 29.81, max 30.52).

| Positions | Median ms | Min | Max | × one position | Effective TFMA/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 (today's kernels) | 29.96 | 29.81 | 30.52 | 1.000 | 0.27 |
| 2 | 29.80 | 29.73 | 29.99 | 0.995 | 0.53 |
| 4 | 30.81 | 30.71 | 32.67 | 1.028 | 1.03 |
| 8 | 45.04 | 45.02 | 45.31 | 1.503 | 1.41 |
| 16 | 88.67 | 88.61 | 88.90 | 2.959 | 1.43 |

The gate set for the speculative step (T(4) ≤ 1.15 × T(1), T(8) ≤ 1.4 × T(1)) passed at four positions and failed at eight. From four positions on the kernels stop being bound by the weight read: with the loads of weights and activations replaced by register arithmetic, eight positions still took 26.9 ms of arithmetic alone (2.36 TFMA/s), about the time of the weight read, and the activation loads (about 8.6 ms) and weight loads do not hide under it. Keeping the next block's weights in flight, staging activations in threadgroup memory, and a transposed mapping with uniform activation loads were all slower; splitting the positions of a threadgroup between SIMD groups that share rows was the largest gain at eight and sixteen.
