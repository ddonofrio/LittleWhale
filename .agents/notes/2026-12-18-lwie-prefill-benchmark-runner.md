# Reproduce the LWIE prefill comparison

The comparison rotates fresh processes for LWIE, ordinary llama.cpp,
and the same llama.cpp build with Q8 projections requested in FP32.
Load and tokenization are outside the timed interval. The runner
checks that the first greedy ID is identical in all three modes,
and that LWIE's continuation IDs and bytes are stable across runs.
The llama.cpp probe only returns the first ID. It logs the Metal
kernel used for the Q8 projections so the ordinary and precision-matched
references cannot be accidentally conflated.

For this comparison use an M5 Pro on AC power, OmniCoder 9B Q8_0 and
FP16 K/V on both engines. Stop other inference workloads before you
start. Build the [pinned llama.cpp probe](2026-12-18-lwie-llama-projection-precision.md#reproduce-the-reference).
For LWIE:

```sh
cargo build --release --manifest-path inference/Cargo.toml --bin lwie \
  --features prefill-hybrid,kv-fp16,kv-shared,split-ffn,ffn-down-tile,recurrent-gates-fused,vocab-prune
LWIE=inference/target/release/lwie
prompt="$(cat inference/tests/fixtures/python_decode_3000.py; printf x)"
prompt="${prompt%x}"
LWIE_PREFILL=hybrid "$LWIE" "$MODEL" --text "$prompt" > "$WORK/ids-source.log" 2>&1
sed -n 's/^input_ids=//p' "$WORK/ids-source.log" > "$WORK/ids-3000.json"
python3 -c 'import json,sys; from pathlib import Path; ids=json.loads(Path(sys.argv[1]).read_text()); assert len(ids)==3000; Path(sys.argv[2]).write_text(json.dumps(ids*2)+"\n")' \
  "$WORK/ids-3000.json" "$WORK/ids-6000.json"
python3 inference/tests/benchmark_prefill.py \
  --lwie "$LWIE" --llama-probe "$LLAMA_PROBE" --model "$MODEL" \
  --ids "$WORK/ids-3000.json" --out "$WORK/prefill-3000"
```

Set `MODEL` to the GGUF, `LLAMA_PROBE` to the compiled diagnostic,
and `WORK` to an existing scratch directory. If Cargo uses a custom
target directory, set `LWIE` to the binary built there. To test 6,000
positions use `ids-6000.json` and a new output directory. Both JSON
inputs are arrays of token IDs; the 6,000-position case repeats the
exact 3,000 IDs rather than retokenizing a concatenated file.

The runner writes one log per engine and round, and a summary only
after all three rounds pass. The initial text call only obtains IDs;
it is not part of the comparison. The timed calls all receive the
same verified IDs directly.

## Latest balanced campaign

LWIE runtime [f02a6b10](https://github.com/ddonofrio/LittleWhale/commit/f02a6b1037f4d44dd07c0167527f2ebdf6a3ec03),
llama.cpp b13368, shared GGUF and FP16 K/V. Values are median
milliseconds of three rotated rounds.

| Prompt IDs | LWIE FP32 projections | llama.cpp stock | llama.cpp FP32 Q8 projections | First ID |
| ---: | ---: | ---: | ---: | ---: |
| 3,000 | 7,934.4 | 2,735.82 | 7,598.88 | 727 |
| 6,000 | 15,467.5 | 5,716.18 | 15,605.8 | 12,237 |

At 3,000 the LWIE median was 4.4% longer than the precision-matched
reference. At 6,000 it was 0.9% lower, winning two of three rounds.
Ordinary llama.cpp remained 2.90x and 2.71x faster respectively.
It stages projection operands in FP16 while accumulating in FP32;
that is not a change to the stored Q8_0 weights. Comparing
projections at FP32 is not proof of bitwise parity of the full engines.


The runner's own 3,000-ID smoke campaign produced medians 7,906.4,
2,733.96, and 7,600.00 ms respectively, with first ID 727. That
is a separate campaign, not an additional set of replicates pooled
with the table above.
