# Measure the paired LWIE decode noise floor

Step 0 of the [generation experiment plan](2026-12-17-plan-lwie-generation-experiments.md) measured seven alternating A/A pairs per context, with 100 generated IDs each and 99 timed decode steps. The [ignored test](../../inference/src/native_model.rs) built with `vocab-prune,ffn-down-tile,split-ffn,kv-shared`, loaded OmniCoder-9B Q8_0 once and restored the same recurrent state and causal KV prefix before each run. Each context had one warm-up; every replay returned identical IDs. The M5 Pro ran on AC power with Low Power Mode off.

| Input | Median absolute paired difference | Min–max | Twice median, as a screening threshold |
| --- | ---: | ---: | ---: |
| 13 tokens, Quijote | 0.0404 tok/s (0.123%) | 0.0032–0.2539 tok/s (0.010%–0.774%) | 0.0809 tok/s (0.245%) |
| 3,000 tokens, verified comparison prompt | 0.0113 tok/s (0.0415%) | 0.0015–0.0423 tok/s (0.0056%–0.156%) | 0.0226 tok/s (0.0830%) |

These thresholds describe steady-state, same-session replay, not cold launches or cross-engine comparisons. Large short-context excursions can still occur; repeat close results. Percent differences use the mean speed of each pair. The long fixture is the ID array from the 3,000-token comparison in the [research log](2026-12-17-lwie-generation-research.md).

Reproduce with `LWIE_TEST_GGUF` set to the model and `LWIE_TEST_LONG_IDS` set to the verified JSON ID array:

```sh
cargo test --release --manifest-path inference/Cargo.toml --lib \
  --features vocab-prune,ffn-down-tile,split-ffn,kv-shared \
  measure_paired_decode_noise -- --ignored --nocapture
```
