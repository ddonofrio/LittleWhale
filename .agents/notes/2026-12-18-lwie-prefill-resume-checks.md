# Verify wide LWIE prefill when resuming an existing context

The [wide hybrid projection tests](2026-12-18-lwie-rebalance-wide-prefill.md) now also exercise an existing context. The reference and candidate build identical prefixes before comparing the previous single-call CPU split with the published wide split. The new offset/length cases are 17/1,024, 17/1,025, 63/1,985, and 257/3,000. The test verifies both FP16 and FP32 K/V.

In all 16 cases (eight lengths and offsets per cache precision), the recurrent state, live K/V and first-token logits agreed bit for bit. The first and following greedy IDs matched, and neither arm changed the sentinel planted one slot beyond the live K/V range. No runtime setting or code path changed. Local logs: `.tmp/lwie-prefill-resume-check/verify-{fp16,fp32}.log`.
