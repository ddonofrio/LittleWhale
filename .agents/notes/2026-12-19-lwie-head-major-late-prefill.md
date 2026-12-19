# Group query tiles by K/V head for late FP16 prefill attention

The [FP16 block reader](../../inference/src/prefill_attention_block.metal) grouped long full-block launches by K/V head. It skipped causal checks for key segments visible to the entire tile and used one rescale-flag writer per SIMD group. This preserved the order and precision of the softmax and both tensor products. The separate entry covered full 2,048-position FP16-cache blocks starting at 22,528 through 47,104 once the existing block-reader policy selected them.

The synthetic M5 Pro campaign measured thirteen full-block boundaries from 24,576 to 49,152 keys. The six-group median saving across all thirteen launches in one layer was 171.697 ms, with 12.874 ms maximum control/paired deviation at that scope. The layouts matched every FP32 output for those tests. This was an isolated attention-kernel comparison.

The named Rust routing regression selected the late entry at every measured boundary and checked the ordinary route at its edges. The same-library fixture matched all output bits and tail guards over the thirteen boundaries and six edge shapes, using identical buffer and parameter layouts. A real OmniCoder check with one model and a controlled cache prefix matched all 65 live ranges, including the recurrent state, the appended cache and first logits.
