# Tune LWIE hybrid projection splits by prompt block width

The first hybrid policy always sent about 20% of each large FFN matrix
to the CPU. Tile counts now shape that split. At 256–383 prompt
positions the CPU takes about 10% of FFN rows. At 384 positions or more,
about 20% also applies to 4096- and 8192-row mixer projections with
4096 inputs. The original weights, FP32 inputs/outputs, two-engine join
and CPU scratch upper bound are unchanged. Smaller blocks and decode
run their original paths.

On M5 Pro, alternating the prior and expanded policies in the same CLI
with the 3000-token Python fixture produced 8.934/8.943/8.947 s and
8.655/8.692/8.719 s to first token, respectively: 2.8% off the current
hybrid median. The final policy makes the same decisions at 3000 on
this fixture. All 3000 input IDs and 21 output IDs and bytes matched.
For 257, 385 and 509 positions, three pairs with the final policy
reduced the median from 1.4842 to 1.4822 s, 1.7672 to 1.7036 s and
2.3968 to 2.3398 s, respectively, with all continuations identical.
The 257-position timing is effectively unchanged.

With the original GGUF, 257, 385, 509, 513 and 3000 input positions
matched the GPU-only blocked path byte-for-byte in the live recurrent
state, history, K/V cache and full first-token logits, in both K/V
precisions. The routing unit test covers each threshold and checks the
worst split still fits the allocated CPU workspace.
