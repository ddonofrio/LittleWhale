# Attribute LWIE's prompt and step time at 50,000 tokens of context

The contest moved to prompts of 50,000 tokens. Nobody had measured where LWIE's time goes at that length, so the engine gained a profiler and the attention fixture a long-context mode, and both were run on Python source (the top-level `.py` files of the Command Line Tools' Python 3.9 library, in sorted order, concatenated, tokenized once and cut to length), `LWIE_PREFILL=fp16`, the validated build, `LWIE_CAPACITY=51200`.

- `LWIE_PREFILL_PROFILE=coarse|stages` and `LWIE_STEP_PROFILE=coarse|stages|alternate` ([native_hybrid.rs](../../inference/src/native_hybrid.rs)) time a prompt and each step by block and stage from the command buffers' GPU stamps, with the host time around them; see the [inference README](../../inference/README.md#profiling-a-prompt-and-a-step). Cutting into more than a few thousand command buffers starves the GPU (about 0.35 ms of host per buffer), so short stages are read from the coarser splits.
- [attention_chunked_timing_metal.swift](../../inference/tests/attention_chunked_timing_metal.swift) runs at long contexts, times the reader's two kernels apart against a plain read of the same bytes, and removes the score or the value half through diagnostic macros in [attention_chunked.metal](../../inference/src/attention_chunked.metal).

Time to the first token, fresh process, one run per length:

| Prompt IDs | First token | GPU | Attention | ns per (query, key) pair and layer |
| ---: | ---: | ---: | ---: | ---: |
| 8,000 | 8.58 s | 8.19 s | 2.12 s | 8.3 |
| 16,000 | 21.71 s | 21.22 s | 9.48 s | 9.3 |
| 32,000 | 65.76 s | 65.57 s | about 42.1 s | 10.3 |
| 50,000 | 160.71 s | 160.23 s | about 123.8 s | 12.4 |

- Everything but the attention is 0.729 s per 1,000 positions, the same in every 1,024 block: the FP16 TensorOps multiply 538 ms (FFN gate and up 251, down 130, the 4,096-wide and 8,192-wide projections 84 and 83; about 12 TFMA/s in every large family), FP16 operand staging 100, the recurrent layers 60 (the sequential update 47), activation and norms 30. The wait for the GPU to start in a fresh process is 0.2 to 0.5 s; encoding takes 4 to 23 ms; nothing else on the host.
- The attention of the blocks (`lwie_prefill_attention_pair_half`) asks for 2 KiB per (query, key) pair and layer; its cost per pair rises with the length as the prefix outgrows the on-chip caches. At 50,000 it is 77% of the prompt.
- One step at 50,000 tokens of context takes 40.6 to 40.8 ms of GPU: projections 26.1, the chunked reader 11.0 (27%), vocabulary 2.9. In the fixture the reader takes 1.37 ms per layer against 0.68 ms for a plain read of its 204.8 MB of K and V at 303 GB/s: its value accumulation reads at 54% of the bus, its score half at 83%, and its merge, 16 threadgroups walking 782 chunk records each, adds 0.29 ms.

Nothing in the engine's arithmetic changed. The full report is `.build/lwie/reports/T7-prefill-gap.md` in the worktree that made it (not committed).
