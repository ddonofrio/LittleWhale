# Use a single projection tile for a partial LWIE prefill block

The previous blocked path broke up the last 16–31 known positions
into multiple four-position projections. Use one physical
32-position tile instead. Its lanes are independent across prompt
positions. Only live positions enter normalization, attention,
recurrence, and persistent caches. FP32 K/V stages the projection
in scratch and copies live positions only; the optional FP16 K/V
pack also writes just the live positions. No extra model allocation,
change to stored Q8_0 bytes or projection precision, or change to
the default serial path or generation. FP32 rounding order differs
from the older short path.

Three alternating CLI pairs per prefix length on M5 Pro, same
OmniCoder-9B Q8_0, hybrid prefill, FP16 K/V. Time to first greedy ID
excludes load and tokenization. Input IDs, five continuation IDs
and emitted bytes matched in every short pair.

| Prompt IDs | Previous median, ms | Partial tile median, ms | Paired median reduction |
| ---: | ---: | ---: | ---: |
| 17 | 1077.5 | 826.2 | 23.8% |
| 31 | 1451.4 | 815.3 | 43.8% |
| 57 | 1168.1 | 1003.3 | 15.4% |

All three short pairs improved at each count.

On the 3,000-ID Python fixture, the three old→new pairs were
7.7665→7.5406, 8.0128→7.5760, and 8.2496→7.9897 seconds.
The paired median reduction was 3.2%; input IDs, all 21 continuation
IDs and output bytes matched. This is a comparison with previous LWIE,
not a new measurement against llama.cpp.

The all-feature and blocked-only Rust release suites passed (72 and
64 non-ignored tests, respectively).

Real-model regressions used both cache precisions, exact greedy
continuations, a sentinel on the next unwritten cache slot, and a
nonzero starting position. The largest first-logit deviation from
previous LWIE was 0.00034630 with FP16 K/V and 0.00002730 with FP32 K/V.
These observations do not imply bitwise equality or universal output
parity.
