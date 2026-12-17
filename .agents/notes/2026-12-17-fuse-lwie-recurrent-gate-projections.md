# Fuse LWIE recurrent alpha and beta projection dispatches

The [updated decode profile](2026-12-17-profile-lwie-validated-decode.md) identified alpha and beta as the lowest logical-payload-rate projections. The optional [Metal kernel](../../inference/src/recurrent_gate_pair.metal) mapped each independent rank-32 projection to half of a single dispatch, preserving its lane assignment, Q8_0 bytes, FMA order and output buffers. This removed 24 dispatches per token across the 24 recurrent layers. It did not change model loading, default decode, or the batch verifier.

A prototype selected the original or fused dispatch at runtime in the same resident model. Seven alternating pairs per context started from the same recurrent state and causal KV prefix, timed 99 decode steps, and matched every subsequent ID. The three prior Q8 features and automatic shared K/V were active in both arms. The installed experimental build also matched the original CLI's 100 Quijote IDs and bytes.

| Context | Median rates, original / fused | Median paired gain | Pair range | Paired noise threshold |
| --- | ---: | ---: | ---: | ---: |
| 13 tokens | 32.86 / 33.05 tok/s | +0.501% | +0.357% to +0.613% | 0.245% |
| 3,000 tokens | 27.24 / 27.35 tok/s | +0.423% | +0.273% to +0.471% | 0.083% |

The gain cleared twice the [noise floor](2026-12-17-measure-lwie-decode-noise.md) at both tested contexts. Kept as `recurrent-gates-fused`, off by default. Local benchmark receipts: `.tmp/lwie-generation-study.zc7biv/gates.log`, `gates-long.log` and `gates-cli.log`.
