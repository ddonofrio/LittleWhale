# Add the exact speculative step to LWIE

LWIE generated one token per pass over the weights, about 32 tokens/s on the M5 Pro. The `speculative` feature now runs a speculative step: the suffix-lookup proposer guesses the next tokens, [one pass](../../inference/src/speculate.rs) computes the model's greedy token at the last emitted token and up to seven guesses (widths 2, 4 and 8, on the [exact multi-position projections](2026-12-18-lwie-multi-position-projections.md)), the engine keeps the agreed prefix plus the model's next token, and a rollback restores a state snapshot and replays the kept positions of each recurrent layer from an archive of their raw inputs. `LWIE_SPECULATE=lookup` selects it in the console; plain generation stays the default.

Every step of a speculative session uses the attention arithmetic of the pass: the chunked reader's n-row launch (`encode_chunked_rows`) in a build with `attention-chunked`, the blocked prefill's reader otherwise. The policy carries guesses only into the pass with the most tokens expected per unit of cost, from measured pass costs and a running acceptance estimate, and otherwise takes a plain step.

## Exactness

- A pass over n = 2, 3, 4, 5 and 8 known IDs (the model's own and arbitrary ones), at three residues of the convolution ring, at 13 and 3,000 tokens of context, leaves tokens, the logits of every row the plain path scores, recurrent state, convolution history and K/V slots bit-identical to n plain steps: 60 cases, in the build with `attention-chunked` and in the one without.
- A rollback to every kept count from 1 to n leaves the state of the kept plain steps, and the next plain step gives the same token and logits: 44 cases in each build.
- The speculative console returned exactly the 512 greedy IDs of all five dumps (made with plain generation, legacy reader, serial prefill), and so did every one of the 120 timed runs below (60 speculative, 60 plain), each checked against the dump.

## Measurement

Same session per case: the prompt is processed once by plain steps, then plain and speculative generation alternate from that exact state, 5 pairs per length; tokens per second after the first token, wall clock; chunked build (`vocab-prune,ffn-down-tile,split-ffn,kv-fp16,kv-shared,recurrent-gates-fused,attention-chunked,speculative`), AC power. Gain is the paired ratio, median [min, max].

| Case (prompt IDs) | Tokens | Plain tok/s | Speculative tok/s | Gain | Tokens per pass |
| --- | ---: | ---: | ---: | ---: | ---: |
| code-edit-store (1,542) | 100 | 32.70 | 131.18 | +300.8% [294.3, 302.4] | 6.19 |
| | 512 | 32.67 | 151.99 | +365.2% [356.2, 375.5] | 7.63 |
| python-3000 (3,000) | 100 | 32.23 | 76.18 | +137.2% [132.5, 144.2] | 3.19 |
| | 512 | 32.20 | 56.95 | +77.4% [76.0, 78.0] | 2.11 |
| python-trite-upper (21) | 100 | 32.73 | 66.04 | +102.2% [100.5, 102.7] | 2.36 |
| | 512 | 32.87 | 71.28 | +116.5% [116.4, 117.8] | 2.69 |
| quijote-13 (13) | 100 | 32.55 | 32.11 | −1.3% [−1.6, −1.0] | 1.00 |
| | 284, before the loop | 32.69 | 33.27 | +1.6% [1.1, 2.1] | 1.05 |
| | 512 | 32.68 | 51.09 | +55.7% [54.8, 57.7] | 1.70 |
| quijote-3000 (4,252) | 87, before the loop | 31.46 | 30.23 | −4.3% [−4.5, −3.9] | 1.02 |
| | 100 | 32.11 | 33.25 | +3.5% [2.8, 4.2] | 1.11 |
| | 512 | 32.07 | 75.90 | +138.3% [133.2, 139.4] | 2.99 |

Pass cost (median of 12, against a plain step at the same context): width 2 1.06–1.07, width 4 1.09–1.13, width 8 1.55–1.76, plus 0.90–0.98 ms for a rollback. The gains past the Don Quixote loops come from the model repeating its own output; before them the proposer has almost nothing to offer, and the step is within −4.3% to +1.6% of plain generation. A first policy that carried every guess into the best-case pass lost 11.5% there.
