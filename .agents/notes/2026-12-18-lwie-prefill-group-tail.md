# Group the final tiled LWIE prefill block

Blocked prefill packed each matrix once for all remaining complete
32-position tiles after the last full block. The ordinary four-position
tail and the final greedy token retained their prior paths. Scratch sizing
and resident Q8_0 weights did not change.

Three alternated pairs on the 3,000-token Python fixture measured a median
of 10.373 s before and 9.775 s after (5.8% faster). Two pairs on the first
509 tokens measured 2.957 s before and 2.419 s after (18.2% faster).
Matching runs produced the same 21 continuation IDs and bytes. Five
boundary and long-context cases in each of FP16 and FP32 K/V modes
also matched live state, active cache and first logits byte for byte.

The full optimized CLI configuration reproduced all 21 IDs and bytes
and reached its first token in 9.599 s in the shipping smoke test.
