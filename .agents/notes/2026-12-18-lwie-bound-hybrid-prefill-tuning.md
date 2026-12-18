# Bound further LWIE hybrid projection tuning

The [wide prefill runtime](2026-12-18-lwie-rebalance-wide-prefill.md) stays at 28% CPU share for 960 or more physical prompt positions. All experiments used the same OmniCoder Q8_0 and FP32 projection operands and preserved the sampled greedy output IDs and bytes. Timings are first-token latency with load and tokenization excluded. Each comparison alternated new processes without another inference workload.

* **30% CPU on the widest shapes.** Increasing the CPU share for 8,192×4,096 and 12,288×4,096 projections lost all 12 pairs across 1,857, 3,000, and 6,000 IDs. Paired median latency increased by 1.19%, 0.43%, and 1.60%, respectively. The other shapes stayed at 28%.
* **Apply the wide split at 832 positions.** At 6,000 IDs the paired improvement was 1.96% and 2.34% in two distinct campaigns. At 3,000 it was 0.73% and -0.60%. At 1,857 it was 2.98% and 0.48%. At the short boundary it was 0.50% at 897 and 0.12% at 833. This does not support a universal threshold change.
* **Submit the preparation and GPU projection together.** Following [Metal shared-event synchronization](https://developer.apple.com/documentation/metal/mtlsharedevent), the CPU expanded immutable weight rows while Metal prepared the input, then waited for the event before using the activations. One command buffer contained both compute passes. The paired median improved 1.33% at 6,000 in two of three pairs but regressed 0.33% at 3,000 in two of three. It was not integrated.

In a separate instrumented trace at 6,000 IDs, 1,024-position blocks with the current 28% split had median CPU wall time and GPU device time of 4.08/4.44 ms for 4,096×4,096, 12.74/13.28 for FFN down, 7.77/8.74 for 8,192×4,096, and 12.21/13.04 for FFN up. The CPU and GPU intervals overlap, and the GPU measurement excludes host submission overhead. The gaps did not translate into a gain from transferring more rows to the CPU.

Local logs are under `.tmp/lwie-prefill-accelerate-shape-share/`, `.tmp/lwie-prefill-accelerate-threshold/`, `.tmp/lwie-prefill-hybrid-event/`, and `.tmp/lwie-prefill-hybrid-critical/`. Production generation, precision, and defaults were not changed.
