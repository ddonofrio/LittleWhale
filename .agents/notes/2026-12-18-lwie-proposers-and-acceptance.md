# Add LWIE proposers and an offline acceptance simulator

LWIE's planned speculative step checks n proposed tokens in one pass and keeps the longest prefix that equals the model's own greedy tokens. This change built the half that needs no GPU, behind the new opt-in `speculative` feature ([inference README](../../inference/README.md#speculative-step-proposers-and-the-acceptance-simulator)):

- [`agreement`](../../inference/src/agreement.rs) moved out of the test-only batch verifier and now accepts any width n ≥ 1, with the off-by-one convention stated: position i consumes `pass[i]` and yields the model's token after it, so proposal `pass[i]` is judged against `output[i - 1]`.
- [`Proposer`](../../inference/src/propose.rs) is the interface the engine will call between passes (`observe`, `propose`, `feedback`), with `NoProposer` and `SuffixLookup`: the longest earlier occurrence of the current suffix (up to 32 tokens) in the prompt and output, found through an incremental k-gram index, proposes what followed it, up to `alpha` times the match length.
- [`simulate`](../../inference/src/simulate.rs) and the `lwie-accept` binary replay a greedy dump pass by pass and report acceptance and projected rates for cost tables, against an oracle.
- The console's output cap rose from 256 to 1,024 tokens, to dump 512 tokens.

The suffix proposer's default (`min_match` 1, `alpha` 2, latest occurrence) came from a sweep of `min_match` 1 to 8, `alpha` 0.5 to 4 and both choices on the five dumps below, ranked by the geometric mean of projected tokens per second under R1's predicted pass costs. A low gate won because the predicted cost of a wider pass is small (T(2)/T(1) = 1.13); with steeper measured costs the gate must be redone. The latest and the most frequent occurrence were within 0.5% of each other; the latest was kept as the simpler and cheaper rule.

Mean tokens emitted per pass, suffix proposer / oracle, 512 greedy tokens per case (OmniCoder-9B Q8_0, serial prefill, build `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune`):

| Case (prompt IDs) | n = 2 | n = 4 | n = 8 | n = 16 |
| --- | ---: | ---: | ---: | ---: |
| Don Quixote, README prompt (13) | 1.33 / 2.00 | 1.57 / 3.99 | 1.73 / 7.98 | 1.82 / 15.97 |
| Don Quixote fixture (4,252) | 1.65 / 2.00 | 2.42 / 3.99 | 3.12 / 7.98 | 3.62 / 15.97 |
| Trite Python upper-case prompt (21) | 1.68 / 2.00 | 2.40 / 3.99 | 2.79 / 7.98 | 2.99 / 15.97 |
| Python fixture (3,000) | 1.54 / 2.00 | 2.04 / 3.99 | 2.17 / 7.98 | 2.20 / 15.97 |
| Code edit, repeat a module with one change (1,542) | 1.99 / 2.00 | 3.96 / 3.99 | 7.74 / 7.98 | 15.03 / 15.97 |

Both Don Quixote outputs fall into verbatim self-repetition (the short prompt after 284 tokens, the fixture after 87), and the lookup gains there. Before the loop the proposer emits 1.05 to 1.07 tokens per pass on both. The short prompt's first 284 tokens recite the novel's first paragraph almost word for word; the fixture's continuation is not the novel's text. A proposal costs about 0.02 µs at 6,000 tokens of context; observing a token about 0.2 to 0.4 µs, with rare spikes of up to 1.4 ms when the index rehashes (`reserve` avoids them).
