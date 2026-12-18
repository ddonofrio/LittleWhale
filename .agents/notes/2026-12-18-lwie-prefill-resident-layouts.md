# Read optimized resident FFN layouts during LWIE prefill

Blocked prefill learned to transpose gate/up weights stored by `split-ffn`
and down weights stored by `ffn-down-tile`. The transposition copied Q8_0
values and scales exactly into the same reusable projection scratch. The
four-position tail used the existing tiled down kernel where appropriate.
Loading, default serial prefill, and greedy generation kept their existing
weight layouts and dispatch paths.

The 13-case real-model regression with both FFN features and FP16 K/V matched
all nine greedy IDs per case between blocked and serial processing. A separate
CLI run with vocabulary pruning also matched all 21 generated IDs on the
3,000-token Python fixture.

The preceding blocked-prefill commit was measured again using one binary for
serial and blocked modes. On the same 3,000 input IDs with FP16 K/V, serial
LWIE took 93.693 s once, and blocked LWIE took 10.403, 10.499 and 11.015 s
(10.499 s median). llama.cpp b13368 reached its first visible byte after the
ready marker in 2.719, 2.876 and 2.907 s. LWIE timed input IDs to greedy
selection internally, while the llama.cpp observation included the stdout
handoff. All runs matched the 21-token continuation. This was an 8.92-fold
speedup over serial LWIE on this fixture, not parity with llama.cpp.
