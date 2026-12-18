# Use the MTP head as the speculative loop's second proposer

The speculative step had one proposer, the suffix lookup. It is free, but it has nothing to offer on text that does not repeat its context. On Don Quixote, before the model starts repeating itself, the lookup gave +1.8% and −4.2% over plain steps. The model's own [MTP head](2026-12-18-lwie-mtp-proposer.md) predicts such text: 65 to 97% at the first drafted position, at 2.4 ms per drafted token with the `high:131072` vocabulary step.

What changed:

- **Console mode.** `LWIE_SPECULATE=mtp` (a build with `mtp`, and `LWIE_MTP_GGUF` set) runs [`generate_mtp`](../../inference/src/mtp_session.rs) with two proposers. `LWIE_SPECULATE=lookup` still means the lookup alone. The output stays that of plain greedy steps, because every token comes from a verified pass.
- **Cycle.** A cycle has two command buffers. The first is the pass, whose tokens are read back and judged by `agreement`. The second holds everything that depends on the verdict:
  - the rollback (`encode_replay`);
  - the head's catch-up of the kept positions, from the pass's own final normalized rows (`Scratch::final_row`, which the vocabulary already read);
  - the pending row moved to the last kept position;
  - a draft from the kept anchor.

  A plain step's hidden state is copied out of the decode scratch before the catch-up reuses that scratch.
- **Policy.** It is in [`speculate.rs`](../../inference/src/speculate.rs).
  - **Draft length.** `carry_drafted` gives each drafted token its cost, 0.078 plain steps with `high:131072` and 0.135 with the exact step (`MtpHead::draft_cost`), and weighs every count against the pass's cost. It never drafts what the expected accepted tokens cannot repay.
  - **Source.** `pass_rate` compares the lookup's expected rate with the head's, net of the drafts. The lookup is used when it rates at least as high, and then the head does not draft.
  - **Estimates.** Each proposer keeps its own acceptance estimate. The lookup's guesses that were not carried are judged against what the pass emitted, which costs nothing. A first version only let the unused estimate drift back to its prior. That version kept the head drafting through the Quixote loops, where the lookup is free: on quijote-3000 at 512 tokens it measured 76.5 against the lookup's 76.7 tok/s, and on the deep passage 71.8 against 84.5.
- **Prompt.** `prefill_with_head` consumes a serial prompt with the head's catch-up at every position. With blocked prefill (`LWIE_PREFILL=blocked`, `hybrid` or `fp16`) the head's cache starts empty at the first generated token. The blocked prefill skips the last layer's attention output, FFN and output norm for the positions it consumes, so no final hidden state exists to feed the head.
- **New prose fixture.** [`quijote_deep_3000.txt`](../../inference/tests/fixtures/quijote_deep_3000.txt) is 3,097 tokens from the middle of the Second Part of Don Quixote, Project Gutenberg ebook 2000, cut at a sentence end.

## Exactness

- **Console.** In the validated build plus `speculative,mtp`, `LWIE_SPECULATE=mtp` returned exactly the 512 IDs of all five dumps, both with a serial prompt and with `LWIE_PREFILL=fp16`.
- **Measurement.** All 300 timed runs below matched their reference: the dump, or for the deep passage the plain run in the same session.
- **Unchanged tests.** The pass and rollback bit-identity tests (`speculate_check.rs`) are unchanged.

## Speed

Expected, written before measuring, from the C7 projection with 3-token drafts:

| Case | Expected tok/s |
| --- | ---: |
| python-3000 | about 89 |
| python-trite-upper | about 92 |
| code-edit-store | about 97 (the lookup alone already gave 152) |
| quijote-13 | about 52 |
| quijote-3000 | about 76 |

Before the loops, on the two Quixote cases, I expected about +50%.

Conditions:
- **Build:** `prefill-fp16,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune,attention-chunked,speculative,mtp`, chunked reader.
- **Session:** the prompt consumed once, serially, with the head's catch-up, and the state restored before each run.
- **Runs:** 5 rounds per length, each running plain steps, the lookup loop and the lookup-plus-head loop in an order that rotates every round.
- **Figures:** tokens per second after the first token, median [min, max]. Gains are per round against the plain run of the same round.
- **Test:** `native_model::mtp::loop_measurement::mtp_measure_against_plain_and_lookup`.

| Case (context) | Tokens | Plain | Lookup | Lookup + head | Lookup gain | Lookup + head gain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| code-edit-store (1,542) | 100 | 32.82 | 123.64 | 120.23 | +276.9% [272.9, 285.2] | +266.2% [262.6, 268.2] |
| | 300 | 32.79 | 144.18 | 139.22 | +342.2% [322.5, 348.2] | +325.6% [311.2, 327.9] |
| | 512 | 32.64 | 152.96 | 145.76 | +366.3% [357.9, 372.5] | +344.4% [335.6, 349.7] |
| python-3000 (3,000) | 100 | 32.43 | 76.71 | 85.09 | +136.8% [134.9, 137.8] | +162.3% [160.3, 163.6] |
| | 300 | 32.27 | 60.48 | 82.16 | +87.5% [86.7, 87.8] | +155.0% [152.7, 157.8] |
| | 512 | 32.32 | 57.57 | 82.15 | +78.2% [77.4, 78.2] | +154.2% [151.7, 154.8] |
| python-trite-upper (21) | 100 | 32.90 | 66.21 | 98.34 | +101.8% [99.2, 102.5] | +199.3% [198.5, 199.7] |
| | 300 | 32.83 | 67.48 | 94.86 | +105.4% [105.3, 106.9] | +188.6% [184.6, 192.8] |
| | 512 | 32.93 | 72.26 | 94.94 | +119.6% [117.0, 120.1] | +188.5% [182.2, 193.3] |
| quijote-13 (13) | 100 | 32.81 | 32.15 | 47.22 | −1.9% [−2.3, −1.9] | +44.6% [43.7, 44.9] |
| | 284, before the loop | 32.74 | 33.33 | 47.08 | +1.8% [1.5, 2.2] | +43.8% [43.2, 44.2] |
| | 300 | 32.89 | 34.75 | 48.71 | +5.7% [5.5, 6.1] | +48.1% [47.9, 49.5] |
| | 512 | 32.89 | 51.75 | 68.46 | +57.4% [57.4, 57.5] | +108.2% [104.1, 108.8] |
| quijote-3000 (4,252) | 87, before the loop | 31.90 | 30.54 | 42.74 | −4.2% [−4.4, −4.0] | +34.0% [33.8, 34.5] |
| | 100 | 31.97 | 33.13 | 44.80 | +3.6% [3.6, 3.8] | +40.2% [40.0, 40.2] |
| | 300 | 31.93 | 66.30 | 78.91 | +107.6% [107.3, 108.4] | +147.2% [145.9, 147.5] |
| | 512 | 31.93 | 76.72 | 87.81 | +140.3% [139.9, 140.8] | +175.0% [171.1, 175.6] |
| quijote-deep (3,097) | 100 | 32.13 | 42.66 | 53.46 | +32.7% [32.6, 33.1] | +66.3% [65.8, 66.5] |
| | 300 | 32.17 | 63.32 | 71.38 | +96.8% [96.6, 97.5] | +122.0% [121.7, 123.9] |
| | 512 | 32.14 | 84.75 | 92.46 | +163.7% [162.3, 164.0] | +187.6% [185.7, 188.3] |

The model's continuation of the deep passage is new text, not the novel's. After about 60 tokens it starts cycling a list ("ni de blanco ni de negro, ni de bueno ni de malo, …"): the first repeated 10-token sequence ends at token 117 and began at token 62.

How the two-proposer loop got its tokens, at 512 tokens:

| Case | Tokens per pass, lookup alone → both | Lookup passes, accepted / carried | Head passes, accepted / carried | Second submission per cycle |
| --- | --- | --- | --- | ---: |
| code-edit-store | 7.63 → 7.63 | 67, 447/453 | 0 | 1.77 ms |
| python-3000 | 2.11 → 4.33 | 30, 72/123 | 88, 321/432 | 10.5 ms |
| python-trite-upper | 2.69 → 5.11 | 41, 139/252 | 59, 273/316 | 9.2 ms |
| quijote-13 | 1.70 → 2.86 | 35, 207/215 | 144, 128/343 | 6.0 ms |
| quijote-3000 | 2.99 → 4.26 | 56, 271/330 | 64, 121/208 | 5.7 ms |
| quijote-deep | 3.30 → 4.33 | 63, 289/355 | 55, 104/173 | 5.1 ms |

The second submission's time is mostly the drafts at 2.4 ms each. The fixed part, catch-up plus submission, was 1.6 to 1.8 ms per cycle on code-edit-store, where the head never drafted. That fixed part is why the two-proposer loop is 2 to 5% slower than the lookup alone there.

Left for later:

- **Feeding the head from blocked prefill.** The blocked prefill would have to complete the last layer for every prompt position, about 1/32 of the prefill, then catch the head up in batches. That batched catch-up needs an RMS norm that writes into a strided 8,192-wide concat plane, or a split `eh_proj` projection, plus hooks in the three prefill paths and their serial tails. Row by row it would cost about 0.57 s at 3,000 IDs.
- **Batched catch-up in the loop.** It would cut the fixed 1.7 ms per cycle.
- **Drafting at the tail of the pass.** Drafting at the end of the pass itself, to save the second submission when everything was accepted, was not built.
- **Per-position estimate.** A per-position acceptance estimate for the head would fit its decaying chain better than one geometric rate: about 75% at the first position on prose, and much less after.
