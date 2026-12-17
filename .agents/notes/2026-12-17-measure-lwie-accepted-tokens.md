# Measure accepted LWIE tokens, not proposed tokens

The opt-in test preallocates verification and rollback buffers and measures accepted output over wall time after the first token. Same M5 Pro, OmniCoder Q8_0 and Quijote prompt with trailing space, 100 generated IDs. All modes emitted exactly the sequential ID sequence. No serving changes.

| Mode | Effective post-first rate | Proposed and accepted beyond anchor |
| --- | ---: | --- |
| Sequential | 31.24 tokens/s | none |
| Four-position ideal control (known future IDs) | 55.96 tokens/s | 72/72 |
| Eight-position ideal control (known future IDs) | 51.87 tokens/s | 84/84 |
| Real suffix lookup, four positions when applicable | 31.23 tokens/s | 0/0 |

Ideal controls use answers from the same model computed earlier, not a practical proposer. They bound this implementation under perfect candidate acceptance without proposer cost. Making the batch wider is not sufficient with these kernels; eight-position correctness passed, but throughput regressed. Actual lookup uses only the prompt and already consumed tokens, and found no usable matches here. To reproduce, enable the batch-verify feature and explicitly run the ignored measure_accepted_quijote_tokens_against_sequential test with LWIE_TEST_GGUF set and exclusive GPU access.
