# Batch known prompt positions in LWIE

The optional [blocked prefill schedule](../../inference/src/prefill.rs) processed
known positions in layer-major blocks and left the final input token and greedy
sampling to the existing native path. It retained Q8_0 weights and FP32
projections, used one temporary matrix for contiguous Q8 block access, kept the
Gated DeltaNet state in registers across the block, and batched attention and
residual normalization. In the last layer, the prefix only needed to populate
K/V; query and FFN outputs for those positions were skipped. Mode selection
remained opt-in and generation stayed on the existing path.

On the M5 Pro, a 3,000-token Python fixture measured 10.348 s from input IDs to
the first output in the experimental CLI, excluding the 1.864 s model load.
The earlier serial FP16-cache run took 92.238 s; timing came from different
sessions. The first 21 LWIE token IDs matched the earlier serial run. The same
omnicoder GGUF and 3,000 input IDs on llama.cpp b13368 produced matching text for
21 tokens in the fresh comparison, with 2.718 s reported for prompt evaluation.
That comparator excluded the greedy sample and used [half operands in its Q8
matmul](https://github.com/ggml-org/llama.cpp/blob/7b923e60af99239b876f33c192b736623ab573cf/ggml/src/ggml-metal/kernels/mul_mm.metal#L3193), so this is not a claim of equivalent TTFT or identical inner numerics.

In the prototype, the ABBA comparison of ordinary versus reordered Q8 input
layouts measured 15.667 s versus 12.007 s median on that fixture. Reordering
preserved the state and first-logit fingerprints and all 21 IDs against the
same tiled arithmetic. Changing serial dot products to FP32 tiled sums was
not bit-exact. The integrated native API matched the first nine greedy tokens against serial
mode in 13 boundary, reset and continuation cases in both K/V modes. The
largest first-step logit differences were 0.01118 (FP16 cache) and 0.00051
(FP32 cache). Tests also checked that short requests do not reserve scratch
and that disabling the option frees it. Scope was limited to tested inputs.

Deeper K tiles (64 and 128) lost to K=32 on both synthetic FFN shapes.
Fusing gate/up with SiLU saved about 3% in an isolated kernel, and the MPS
FP32 route lost after charging for Q8 expansion. Metal 4 FP32 TensorOps saved
about 1.7% in one real run; it was not needed for this option. Four-product
compensated half arithmetic did not reconstruct all FP32 operands exactly on
the synthetic fixture and was not integrated.
