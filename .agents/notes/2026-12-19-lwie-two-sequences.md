# Serve two LWIE sequences in one pass

The contest measures two requests generating in parallel, and LWIE could only serve them one after the other. The `sequences` feature (it implies `speculative`) now holds two sequences in one session and advances both by one token in one pass over the weights.

- [The decode workspace](../../inference/src/decode_workspace.rs) lays out each sequence's recurrent states, convolution rings and K/V caches (`with_sequences`, placed `[layer][sequence]`); one sequence gives the old layout byte for byte. The scratch, rotary table and chunk partials are shared. Each range follows the capacity the session is given.
- `Bindings::select` and `NativeModel::select` bind every layer to one sequence, so the plain step, the blocked prefill and the speculative pass act on it unchanged; each sequence keeps its own position and its own rollback snapshot in the pass's scratch.
- [`Scratch::encode_lanes`](../../inference/src/speculate.rs) is the speculative pass split into lanes: every projection runs once over all lanes' columns (one column per sequence), and the convolution, delta step, rotary preparation, K/V write and attention of each layer run once per lane, with the existing kernels, on that sequence's state. `encode_pass` is its one-lane case. A lane may carry several IDs, which leaves room for speculation per sequence.
- [`sequences.rs`](../../inference/src/sequences.rs) holds `load_sequences`, `select`, `reset_sequence`, `step_sequences` and the joint loop `generate`; the console takes two prompts (`MODE VALUE MODE VALUE [--max-tokens N]`, `--ids-file` included), processes them one after the other through the prefill each would get alone, then generates both together; a sequence that finishes first leaves the other to plain steps.

## Exactness

- After interleaved single steps of two prompts (13 and 62 IDs, both orders of sequences), each sequence's tokens, logits, recurrent state, rings and K/V slots equal those of the prompt run alone, bit for bit; resetting one sequence leaves the other unchanged. Two deliberate faults (attention bound to the wrong sequence; one lane reading the other's ring) each failed this check and the lane check, while the tokens still matched: only the state comparison caught them.
- A lane pass leaves each sequence as its plain steps alone, bit for bit (token, every scored logit row, state, rings, K/V): 60 checks over one ID per lane, lanes swapped, and a lane of three next to a lane of one.
- The joint loop returned, for every sequence, exactly its own plain greedy IDs alone and the dump's IDs: python-3000 with quijote-13, python-3000 with quijote-3000, code-edit-store with python-trite-upper, 512 tokens each, FP16 prefill; and again with the second sequence stopping at 384 tokens, so that the first finished in plain steps.

## Measurement

Expected before measuring (from the code study): a two-sequence pass about 1.09 plain steps at 3,000 tokens of context, so about 58 tokens/s in aggregate against about 31.6 one after the other (+83%), and 29 per sequence. Validated build plus `sequences`, AC power, one process, both prompts prefilled once and restored before each run; 512 tokens per sequence, rate after the first token, 6 rounds of parallel, serial, serial, parallel (order reversed every other round); median [min, max].

| Two prompts of 3,000 IDs (Python fixture, Don Quixote) | Figure |
| --- | ---: |
| Plain step, each sequence | 30.73 and 30.82 ms |
| Two-sequence pass (15 runs) | 33.46 ms [33.35, 35.53], 1.087 plain steps |
| Aggregate, in parallel | 59.66 tok/s [59.63, 59.68] |
| Aggregate, one after the other | 32.54 tok/s [32.52, 32.57] |
| Paired gain | +83.4% [83.15, 83.43] |
| A/A noise, parallel and serial | 0.00% [−0.07, 0.04] and 0.01% [−0.06, 0.09] |
| Per sequence, in parallel | 29.83 tok/s |
| Each alone | 32.59 and 32.49 tok/s |

At 50,000 tokens of context (suite prompts `code-a--new` and `code-b--new`, 50,000 IDs each, `LWIE_CAPACITY=51200`, `LWIE_PREFILL=fp16`, 512 tokens each, one console run each; expected from the study: a pass of 44 to 55 ms, 36 to 45 tokens/s in aggregate, 24 to 27.5 alone):

| Two prompts of 50,000 IDs | Figure |
| --- | ---: |
| First prompt processed | 150.6 s |
| Second prompt processed (its first token at) | 148.4 s (299.0 s) |
| Two-sequence pass (511 passes, wall) | 54.2 ms |
| Aggregate, in parallel | 36.91 tok/s |
| Per sequence, in parallel (from the joint start) | 18.46 tok/s |
| `code-a` and `code-b` alone, after the same prefill | 24.33 and 24.35 tok/s (41.1 ms a step) |
| Aggregate, one after the other (from the two alone runs) | 24.34 tok/s |
| Metal allocated, two sequences | 13.22 GB at load, 13.56 GB after the run |
| Metal allocated, one sequence | 11.37 GB at load |

Both sequences of the pair returned exactly the 512 IDs of their own run alone. These are single runs: the aggregate is 1.52 times the one-after-the-other rate, with no A/A noise measured at this length.
At 50,000 the second sequence costs what its attention reads: the pass is 1.32 alone steps, against 1.09 at 3,000. Each sequence's own K/V read (1.6 GB) does not shrink by sharing the weights.
