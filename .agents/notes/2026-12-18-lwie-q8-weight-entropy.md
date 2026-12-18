# Measure how much information the Q8_0 weights carry

Plain generation is bound by reading 8.43 GB of weights per token, so storing the weights in fewer bytes without loss would raise the ceiling. A [script](../../inference/tests/microbench/q8_entropy.py) read every Q8_0 tensor of the model file once and measured the zeroth-order entropy of the 8-bit values. Expected before measuring: close to 8 bits, because each block of 32 values is scaled so that its largest value is ±127; a value near 7 bits would have opened the route.

| Tensor group | Weights | Bits per weight |
| --- | ---: | ---: |
| FFN down | 1,610,612,736 | 7.666 |
| FFN gate | 1,610,612,736 | 7.674 |
| FFN up | 1,610,612,736 | 7.672 |
| Attention and recurrent projections | 1,952,448,512 | 7.66 |
| Output matrix | 1,151,336,448 | 7.671 |
| Token embedding | 1,017,118,720 | 7.688 |
| **All** | **8,952,741,888** | **7.671** |

The values spread widely: 23.2% have a magnitude of at most 15, 44.7% at most 31 and 75.4% at most 63, and ±127 take 3.2%, one per block. In about 1% of the blocks the other 31 values fit in 7 bits, and in none in 6.

So an ideal entropy coder would save at most 4.1% of the bytes, and it would have to decode at the bus rate of about 290 GB/s to turn that into speed. A fixed-width repacking saves nothing. The route of a lossless, smaller weight format is closed for this file, by measurement: there is no gain of the size that would pay for a decoder. The order of the values within a row was not modeled; a context model could not gain more than these few percent cheaply either.
