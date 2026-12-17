# Profile the validated LWIE decode by weight payload

Step 1 of the [generation experiment plan](2026-12-17-plan-lwie-generation-experiments.md) measured the M5 Pro, OmniCoder-9B Q8_0 and all four validated features, with K/V sharing on auto. It used the Quijote prompt (13 IDs) and the existing 3,000-ID comparison prompt, with 100 generated tokens each. Both matched the original input IDs, generated IDs and output bytes. The local profiler was an instrumented copy of the inference crate, not a change to the shipping bridge.

Each column reports the medians of sampled steps 20, 60 and 90. One serial encoder per dispatch supplied public Metal stage timestamps. Whole-command GPU time rose from normal medians of 29.97/36.38 ms to sampled medians of 32.12/38.36 ms. Stage totals omit inter-encoder gaps; hardware DRAM traffic was not available. Effective GB/s divides logical weight bytes by stage time; it does not measure physical bandwidth or establish a bandwidth ceiling. Vocabulary payload counts the high plane, exact seeds and full Q8 bytes reread for surviving rows, not timing or metadata traffic attributable to other buffers.

| Stage | Short ms | 3,000 ms | Logical weight bytes per step | Logical GB/s, short / 3,000 |
| --- | ---: | ---: | ---: | ---: |
| FFN gate/up | 11.964 | 11.812 | 3,422,552,064 | 286.1 / 289.7 |
| FFN down | 5.970 | 5.900 | 1,711,276,032 | 286.7 / 290.0 |
| Recurrent QKV | 3.031 | 2.999 | 855,638,016 | 282.3 / 285.3 |
| Recurrent Z | 1.584 | 1.567 | 427,819,008 | 270.1 / 273.1 |
| Recurrent output | 1.655 | 1.639 | 427,819,008 | 258.4 / 261.0 |
| Recurrent alpha | 0.182 | 0.182 | 3,342,336 | 18.4 / 18.3 |
| Recurrent beta | 0.169 | 0.171 | 3,342,336 | 19.8 / 19.5 |
| Attention query/gate | 1.010 | 0.998 | 285,212,672 | 282.5 / 285.8 |
| Attention key | 0.159 | 0.160 | 35,651,584 | 223.6 / 223.0 |
| Attention value | 0.162 | 0.163 | 35,651,584 | 220.3 / 219.1 |
| Attention output | 0.527 | 0.521 | 142,606,336 | 270.5 / 273.7 |
| Vocabulary machinery | 2.860 | 2.963 | 578,674,688 / 616,402,176 | 204.4 / 208.0 |
| All other kernels | 1.380 | 7.797 | Not counted as projection weights | — |
| Unattributed GPU time | 1.468 | 1.545 | — | — |

The attention kernel alone was 0.238 ms short and 6.628 ms at 3,000 tokens. This explained nearly all the increase in normal command GPU time. The profiler ranked FFN near the high end of logical payload throughput, but the fourfold-plus difference between small recurrent gate projections and larger projections failed the common-rate gate. The lowest-rate single-position route was the alpha/beta group: 48 dispatches per token, 6.68 MB of weights, about 0.35 ms of total *instrumented* GPU stages. A single packed dispatch for both independent gates is the smallest reasonable follow-up; this profile did not prove that it would improve end-to-end throughput. Measure it against the [paired noise floor](2026-12-17-measure-lwie-decode-noise.md).

Local profile and reference check: `.tmp/lwie-generation-study.zc7biv/profile-summary.log`, `profile-short.log`, and `profile-long.log`. No default or kernel changed in this step.
