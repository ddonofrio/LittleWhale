#!/usr/bin/env python3
"""Compare greedy generation speed of LWIE and stock llama.cpp on identical IDs.

Every run is a fresh process. Both engines receive the same token IDs, no chat
template, and generate 100 greedy tokens. The rate counts the 99 tokens after
the first one, from each engine's own clock of that phase; time to first token
is reported separately. Build LWIE with the features under test and the
companion llama_generation_probe.cpp against the pinned llama.cpp libraries.

Steps, each a subcommand writing into --out:
  prepare  tokenize the four cases with LWIE (untimed) into ids/<case>.json
  modes    one LWIE run per prefill mode and one llama.cpp run per case;
           records which modes return llama.cpp's 100 IDs
  noise    A/A pairs of each engine against itself
  compare  LWIE/llama.cpp pairs, order alternated
A summary is written only when every check of the step passed; otherwise
failures.txt lists them. Logs of every run stay in the step's directory.
"""
import argparse
import ast
import json
import os
from pathlib import Path
import re
import statistics
import subprocess

from benchmark_prefill import exclusive_run, verify_idle

N_PREDICT = 100
MODES = ("fp16", "hybrid", "serial")  # fastest first
PYTHON_SHORT = "# In this way you can convert a string to uppercase.\ndef convert_to_uppercase(text):\n"
QUIJOTE_SHORT = "En un lugar de la mancha, de cuyo nombre no "
FIXTURES = Path(__file__).resolve().parent / "fixtures"
CASES = {
    "quijote-short": dict(text=QUIJOTE_SHORT, length=13),
    "quijote-3000": dict(file=FIXTURES / "quijote_3000.txt", length=3000, cut=True),
    "python-short": dict(text=PYTHON_SHORT),
    "python-3000": dict(file=FIXTURES / "python_decode_3000.py", length=3000),
}


def field(name, log):
    match = re.search(rf"(?:^|\s){name}=([^\s]+)", log, re.M)
    if not match:
        raise ValueError(f"Missing field {name}")
    return match[1]


def output_ids(log):
    match = re.search(r"^output_ids=(\[[^\n]*\])$", log, re.M)
    if not match:
        raise ValueError("Missing output_ids")
    ids = ast.literal_eval(match[1])
    if len(ids) != N_PREDICT:
        raise ValueError(f"Expected {N_PREDICT} generated IDs, got {len(ids)}")
    return ids


def rate(tokens, ms):
    if tokens != N_PREDICT - 1 or ms <= 0:
        raise ValueError(f"Invalid decode timing: {tokens} tokens in {ms} ms")
    return tokens / (ms / 1000)


def parse_lwie(log, ids):
    if ast.literal_eval(re.search(r"^input_ids=(\[[^\n]*\])$", log, re.M)[1]) != ids:
        raise ValueError("LWIE input IDs differ from the case")
    decode_ms = float(field("decode_ms", log))
    return dict(ids=output_ids(log), first_token_ms=float(field("first_token_ms", log)),
                decode_ms=decode_ms, tok_s=rate(int(field("decode_tokens", log)), decode_ms),
                load_ms=float(field("load_ms", log)))


def parse_llama(log, n_input):
    if int(field("input_tokens", log)) != n_input or int(field("perf_prompt_tokens", log)) != n_input:
        raise ValueError("llama.cpp input length differs from the case")
    tokens = int(field("decode_tokens", log))
    if int(field("perf_eval_tokens", log)) != tokens:
        raise ValueError("llama.cpp evaluated a different number of tokens")
    decode_ms = float(field("decode_ms", log))
    return dict(ids=output_ids(log), first_token_ms=float(field("first_token_ms", log)),
                decode_ms=decode_ms, tok_s=rate(tokens, decode_ms),
                perf_tok_s=rate(tokens, float(field("perf_eval_ms", log))),
                perf_prompt_ms=float(field("perf_prompt_ms", log)))


def spread(values):
    return dict(median=statistics.median(values), min=min(values), max=max(values))


def paired_pct(pairs):
    """(reference, candidate) pairs -> candidate relative to reference, percent."""
    return spread([(b - a) / a * 100 for a, b in pairs])


def noise_floor(pairs):
    diffs = [abs(b - a) / a * 100 for a, b in pairs]
    median = statistics.median(diffs)
    return dict(median_abs_pct=median, threshold_pct=2 * median, max_abs_pct=max(diffs))


def pair_order(first, second, index):
    return (first, second) if index % 2 == 0 else (second, first)


def choose_mode(matches):
    for mode in MODES:
        if all(case.get(mode) for case in matches.values()):
            return mode
    return None


def finish(out, summary, failures):
    if failures:
        (out / "failures.txt").write_text("\n".join(failures) + "\n")
        return False
    (out / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    return True


def run_once(target, argv, env, engine_names, timeout=600):
    verify_idle(engine_names)
    with target.open("wb") as stream:
        subprocess.run(argv, env=env, stdout=stream, stderr=subprocess.STDOUT, timeout=timeout, check=True)
    return target.read_text(errors="replace")


class Rig:
    def __init__(self, args):
        self.args = args
        self.names = {p.name for p in (args.lwie, args.lwie.resolve())}
        if args.llama_probe:
            self.names |= {args.llama_probe.name, args.llama_probe.resolve().name}
        self.env = dict(os.environ)
        for flag in ("GGML_METAL_TENSOR_DISABLE", "GGML_METAL_TENSOR_ENABLE", "LWIE_KV_SHARING", "LWIE_PREFILL"):
            self.env.pop(flag, None)
        self.ids = {}
        if (args.out / "ids").is_dir():
            self.ids = {case: json.loads((args.out / "ids" / f"{case}.json").read_text()) for case in CASES}

    def lwie(self, target, case, mode):
        ids = self.ids[case]
        argv = [str(self.args.lwie.resolve()), str(self.args.model.resolve()), "--ids", ",".join(map(str, ids)),
                "--max-tokens", str(N_PREDICT)]
        log = run_once(target, argv, dict(self.env, LWIE_PREFILL=mode), self.names)
        return parse_lwie(log, ids)

    def llama(self, target, case):
        ids_file = self.args.out / "ids" / f"{case}.json"
        argv = [str(self.args.llama_probe.resolve()), str(self.args.model.resolve()), str(ids_file.resolve()),
                str(N_PREDICT)]
        log = run_once(target, argv, self.env, self.names)
        if not re.search(r"flash_attn\s*=\s*auto", log):
            raise ValueError("llama.cpp did not run with automatic Flash Attention")
        return parse_llama(log, len(self.ids[case]))

    def engine(self, name, target, case, mode):
        return self.lwie(target, case, mode) if name == "lwie" else self.llama(target, case)


def prepare(rig):
    out = rig.args.out / "ids"
    out.mkdir(parents=True, exist_ok=False)
    for case, spec in CASES.items():
        text = spec["text"] if "text" in spec else spec["file"].read_text()
        argv = [str(rig.args.lwie.resolve()), str(rig.args.model.resolve()), "--text", text, "--max-tokens", "1"]
        log = run_once(out / f"{case}.log", argv, dict(rig.env, LWIE_PREFILL="fp16"), rig.names)
        ids = ast.literal_eval(re.search(r"^input_ids=(\[[^\n]*\])$", log, re.M)[1])
        if spec.get("cut"):
            ids = ids[:spec["length"]]
        if "length" in spec and len(ids) != spec["length"]:
            raise ValueError(f"{case}: expected {spec['length']} IDs, got {len(ids)}")
        (out / f"{case}.json").write_text(json.dumps(ids) + "\n")
        print(f"{case}: {len(ids)} IDs", flush=True)


def modes(rig):
    out = rig.args.out / "modes"
    out.mkdir(exist_ok=False)
    matches, runs, failures = {}, {}, []
    for case in CASES:
        reference = rig.llama(out / f"{case}-llama.log", case)
        runs[case] = {"llama": {k: v for k, v in reference.items() if k != "ids"}, "llama_ids": reference["ids"]}
        matches[case] = {}
        for mode in MODES:
            result = rig.lwie(out / f"{case}-lwie-{mode}.log", case, mode)
            same = result["ids"] == reference["ids"]
            first_diff = next((i for i, (a, b) in enumerate(zip(result["ids"], reference["ids"])) if a != b), None)
            matches[case][mode] = same
            runs[case][mode] = dict(match=same, first_difference=first_diff,
                                    **{k: v for k, v in result.items() if k != "ids"})
            print(f"{case} {mode}: match={same} first_difference={first_diff}", flush=True)
    chosen = choose_mode(matches)
    if chosen is None:
        failures.append("No LWIE prefill mode returns llama.cpp's IDs on every case")
    finish(out, dict(matches=matches, chosen=chosen, runs=runs), failures)
    (out / "partial.json").write_text(json.dumps(dict(matches=matches, chosen=chosen, runs=runs), indent=2) + "\n")


def pairs_step(rig, step, plan):
    """plan: list of (case, first_engine, second_engine)."""
    out = rig.args.out / step
    out.mkdir(exist_ok=False)
    reference = json.loads((rig.args.out / "modes" / "partial.json").read_text())["runs"]
    rows, failures = [], []
    for case, a, b in plan:
        for index in range(rig.args.pairs):
            order = pair_order(a, b, index) if a != b else (a, b)
            row = dict(case=case, pair=index + 1, order=list(order))
            for slot, name in enumerate(order):
                label = f"{name}{'-' + 'AB'[slot] if a == b else ''}"
                target = out / f"{case}-{index + 1}-{slot + 1}-{name}.log"
                result = rig.engine(name, target, case, rig.args.lwie_prefill)
                if result.pop("ids") != reference[case]["llama_ids"]:
                    failures.append(f"{case} pair {index + 1} {label}: IDs differ from llama.cpp")
                    result["match"] = False
                row["AB"[slot] if a == b else name] = result
                print(f"{step} {case} {index + 1} {label}: {result['tok_s']:.3f} tok/s, "
                      f"first {result['first_token_ms']:.1f} ms", flush=True)
            rows.append(row)
            (out / "partial.json").write_text(json.dumps(rows, indent=2) + "\n")
    return out, rows, failures


def noise(rig):
    plan = [(case, engine, engine) for case in rig.args.cases for engine in ("lwie", "llama")]
    out, rows, failures = pairs_step(rig, "noise", plan)
    summary = {}
    for case in rig.args.cases:
        for engine in ("lwie", "llama"):
            mine = [r for r in rows if r["case"] == case and r["order"][0] == engine]
            summary[f"{case}/{engine}"] = dict(
                tok_s=noise_floor([(r["A"]["tok_s"], r["B"]["tok_s"]) for r in mine]),
                first_token_ms=noise_floor([(r["A"]["first_token_ms"], r["B"]["first_token_ms"]) for r in mine]),
                pairs=len(mine))
    finish(out, dict(lwie_prefill=rig.args.lwie_prefill, floors=summary, runs=rows), failures)


def compare(rig):
    plan = [(case, "lwie", "llama") for case in rig.args.cases]
    out, rows, failures = pairs_step(rig, "compare", plan)
    summary = {}
    for case in rig.args.cases:
        mine = [r for r in rows if r["case"] == case]
        summary[case] = dict(
            pairs=len(mine),
            lwie_tok_s=spread([r["lwie"]["tok_s"] for r in mine]),
            llama_tok_s=spread([r["llama"]["tok_s"] for r in mine]),
            llama_perf_tok_s=spread([r["llama"]["perf_tok_s"] for r in mine]),
            lwie_vs_llama_pct=paired_pct([(r["llama"]["tok_s"], r["lwie"]["tok_s"]) for r in mine]),
            lwie_first_token_ms=spread([r["lwie"]["first_token_ms"] for r in mine]),
            llama_first_token_ms=spread([r["llama"]["first_token_ms"] for r in mine]))
    finish(out, dict(lwie_prefill=rig.args.lwie_prefill, cases=summary, runs=rows), failures)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("prepare", "modes", "noise", "compare"))
    for name in ("lwie", "model", "out"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--llama-probe", type=Path)
    parser.add_argument("--lwie-prefill", choices=MODES, default="fp16")
    parser.add_argument("--pairs", type=int, default=5)
    parser.add_argument("--cases", type=lambda v: v.split(","), default=list(CASES))
    args = parser.parse_args()
    if args.step != "prepare" and not args.llama_probe:
        parser.error("--llama-probe is required")
    if any(case not in CASES for case in args.cases):
        parser.error(f"cases: {', '.join(CASES)}")
    args.out.mkdir(parents=True, exist_ok=True)
    with exclusive_run():
        rig = Rig(args)
        dict(prepare=prepare, modes=modes, noise=noise, compare=compare)[args.step](rig)


if __name__ == "__main__":
    main()
