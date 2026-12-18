# Share large LWIE prefill projections between CPU and GPU

An M5 Pro opt-in routed about one fifth of large FFN output rows to
Accelerate FP32 while Metal processed the other rows. It decoded CPU rows
from the resident Q8_0 format into a single reusable workspace (about
38 MiB), without another model copy. GPU and CPU wrote disjoint tile-aligned
row ranges; subsequent operations waited for both. The environment value
was `LWIE_PREFILL=hybrid` with Cargo feature `prefill-hybrid`.
Smaller prompt blocks and steady-state generation kept their existing paths.

The 3,000-token Python fixture matched all 21 generated IDs in the full
prototype, and the full-state, K/V and first-logit fingerprints matched
the GPU-only blocked path across shares from 12% to 26%. The 20% split
was fastest among the tested shares. An alternate shared-event scheduler
did not materially beat the simpler segmented command path.

The commit preceding this change was profiled using Metal timestamps in
a diagnostic build. Of 8.93 s sampled GPU time, projections took 7.67 s,
attention 0.48 s, repacking 0.35 s, recurrent state 0.22 s, and all other
stages together 0.21 s. The counters were collected at encoder boundaries;
unprofiled wall time on that run was 9.52 s.

On the full configuration in the shipping CLI, three alternated trials
measured 10.055 s GPU-only and 9.157 s hybrid median
(8.9% less). Raw timings in seconds were
9.619, 10.055, 10.083 and 8.958, 9.157, 9.303.
All 21 continuation IDs and bytes matched. Four lengths in each cache mode
(257, 509, 513 and 3,000 IDs) matched state, active cache, and first logits
byte for byte against the GPU-only blocked path. The default remained serial.
