# Let two vocabulary rows share both request inputs

The [greedy high-plane kernel](../../inference/src/vocab_pair.metal)
computed two rows per SIMD group and ran eight such groups per
threadgroup. A single input load served two weight rows. This used
the same packing, error bounds and scratch. The projection still
covered 248,320 rows exactly in 15,520 threadgroups.

The original and tuned grids matched on 40 captured pairs, zero ties
and a large input that required dense refinement. All provisional
scores and upper bounds matched bit for bit. Dense selection confirmed
every winner and retained score. A separate 17-byte index did not
show a reliable additional saving once the grid was held fixed.

For each of six pairs on the M5 Pro, 15 alternating measurements of
24 whole vocabulary selections per arm also included identical-arm
controls. The paired median savings were 317 µs for held-out code,
388 µs for license, 451 µs for held-out prose, 491 µs for code after
50,000 input IDs and 512 µs for a short prose stress case. These
qualified separately. The short code case and the pooled result
failed the noise test. The scope was the selection component only.
