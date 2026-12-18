"""Generation rate of the LWIE console at several output lengths, one fresh process per run.

For each dump (a JSON file with `prompt_ids` and `output_ids`) and each length, the console is run several
times with the dump's prompt IDs. The rate is tokens per second after the first generated token, from the
console's own `decode_ms` and `decode_tokens`. The generated IDs are checked against the dump.

The console is run with the environment this script was started with, so engine options set there apply.
With --lock, each run takes that lock file through lockf(1), so that nothing else measured under the same
lock overlaps it.

Usage:
  python3 generation_rate_at_lengths.py --lwie PATH --model MODEL.gguf --dumps DIR --out DIR \
      [--lengths 100,300,512] [--runs 3] [--lock FILE]
"""
import argparse
import json
import re
import statistics
import subprocess
from pathlib import Path

TIMES = re.compile(r"first_token_ms=([\d.]+) decode_ms=([\d.]+) decode_tokens=(\d+)")
OUTPUT = re.compile(r"^output_ids=(\[.*\])$", re.M)


def parse(log_text):
    """Rate after the first token, time to the first token in ms, and the generated IDs."""
    first, decode_ms, tokens = TIMES.search(log_text).groups()
    return int(tokens) / (float(decode_ms) / 1000), float(first), json.loads(OUTPUT.search(log_text).group(1))


def run(argv, log, lock):
    command = (["lockf", "-k", str(lock)] if lock else []) + argv
    with log.open("w") as stream:
        subprocess.run(command, stdout=stream, stderr=subprocess.STDOUT, check=True)
    return log.read_text()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--lwie", type=Path, required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--dumps", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--lengths", default="100,300,512")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--lock", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    lengths = [int(n) for n in args.lengths.split(",")]
    rows = []
    for dump_path in sorted(args.dumps.glob("*.json")):
        dump = json.loads(dump_path.read_text())
        ids = ",".join(map(str, dump["prompt_ids"]))
        for length in lengths:
            rates, same = [], True
            for index in range(1, args.runs + 1):
                log = args.out / f"{dump_path.stem}-{length}-{index}.log"
                text = run([str(args.lwie), str(args.model), "--ids", ids, "--max-tokens", str(length)], log, args.lock)
                rate, first_ms, got = parse(text)
                rates.append(rate)
                same = same and got == dump["output_ids"][:len(got)]
            rows.append({"case": dump_path.stem, "tokens": length, "median_tok_s": statistics.median(rates),
                         "min_tok_s": min(rates), "max_tok_s": max(rates), "ids_match_dump": same})
            print(rows[-1], flush=True)
    (args.out / "summary.json").write_text(json.dumps(rows, indent=1) + "\n")


if __name__ == "__main__":
    main()
