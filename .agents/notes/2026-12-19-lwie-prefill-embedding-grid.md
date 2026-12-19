# Gather prefill embeddings and compute the first normalization together

The [blocked encoder](../../inference/src/prefill.rs) validated each token
and its packed row offset before binding up to 256 indices at once.
The [trunk kernel](../../inference/src/prefill.metal) preserved the raw
FP32 embedding for the skip connection and computed the first normalized
input in the original reduction order. The head feed used a separate
gather with its own normalization unchanged. Stage profiling followed the
block from the first gather.

The dispatch check covered two full batches, a partial batch, token bounds
and offset overflow. On 33 input cases the raw and normalized vectors
matched the separate kernels bit for bit. [P17 and P18](../../inference/HYPOTHESES.md#round-0-evidence)
recorded the isolated command measurements at 2,048 positions.
