# Serialize LWIE prefill comparisons on the Mac

The [comparison runner](../../inference/tests/benchmark_prefill.py) now holds a nonblocking, per-account lock for the entire campaign. A second runner exits before starting inference. The existing per-arm AC and process checks now include the names and resolved names of both selected executables, covering locally built probes. This prevents overlapping comparisons started through this runner; it is not a GPU-wide lock for unrelated tools.

The new tests used two Python processes to prove contention and release, and mocked process listings for custom executable names. A fresh three-round real comparison completed with the same first ID (727) and matching LWIE output strings and IDs. No benchmark inputs, numerical settings, or engine code changed. The smoke campaign was not pooled into the published timing comparison.
