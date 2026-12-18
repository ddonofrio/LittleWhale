#!/usr/bin/env python3
"""Compare prompt-to-first-token time in fresh processes with pinned llama.cpp modes.

Build LWIE with prefill-hybrid and kv-fp16. Build the companion
llama_prefill_probe.cpp against the pinned llama.cpp Metal libraries. The
first-token time excludes model loading and tokenization. Keep other
Metal work stopped while running this on the M5 Pro.
"""
import argparse
import ast
from contextlib import contextmanager
import fcntl
import json
import math
import os
from pathlib import Path
import re
import statistics
import subprocess
import tempfile


ORDERS = (("lwie", "default", "fp32"), ("fp32", "lwie", "default"), ("default", "fp32", "lwie"))
KERNELS = {
    "default": "kernel_mul_mm_tensor_q8_0_f32",
    "fp32": "kernel_mul_mm_q8_0_f32_prec_f32",
}


def read_ids(path):
    ids = json.loads(path.read_text())
    if not isinstance(ids, list) or len(ids) not in (3000, 6000):
        raise ValueError("The saved fixture must have 3,000 or 6,000 IDs")
    if any(type(token) is not int or not 0 <= token < 248320 for token in ids):
        raise ValueError("Invalid OmniCoder token ID")
    return ids


@contextmanager
def exclusive_run(lock_path=None):
    """Serialize instances of this runner on the current Mac account."""
    if lock_path is None:
        lock_path = Path(tempfile.gettempdir()) / "lwie-prefill-benchmark.lock"
    with lock_path.open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise RuntimeError("Another LWIE prefill comparison is running") from exc
        yield


def verify_idle(engine_names=()):
    power = subprocess.check_output(["pmset", "-g", "batt"], text=True).splitlines()[0]
    if power != "Now drawing from 'AC Power'":
        raise RuntimeError("Run the benchmark on AC power")
    procs = subprocess.check_output(["ps", "-axo", "comm="], text=True)
    pattern = r"(^|/)(lwie(?:-[0-9a-f]+)?|llama-(?:cli|completion|server)|projection-hybrid.*)$"
    active = {Path(proc.strip()).name for proc in procs.splitlines() if proc.strip()}
    if re.search(pattern, procs, re.M) or active.intersection(engine_names):
        raise RuntimeError("Another model or GPU benchmark is running")
    if subprocess.run(["lsof", "-nP", "-iTCP:8888", "-sTCP:LISTEN"], capture_output=True).returncode == 0:
        raise RuntimeError("An inference server is listening on port 8888")


def field(name, log):
    match = re.search(rf"^{name}=([^\n]*)", log, re.M)
    if not match:
        raise ValueError(f"Missing field {name}")
    return match[1]


def verify_lwie(log, ids):
    if ast.literal_eval(field("input_ids", log)) != ids:
        raise ValueError("LWIE input IDs differ")
    tokens = ast.literal_eval(field("output_ids", log))
    return dict(first=tokens[0], ms=float(field("first_token_ms", log).split()[0]),
                continuation=tokens, output_hex=field("output_hex", log))


def verify_llama(log, mode):
    probe = [line for line in log.splitlines() if line.startswith("LLAMA_PROBE ")]
    if len(probe) != 1:
        raise ValueError("Expected one llama.cpp probe summary")
    fields = dict(word.split("=", 1) for word in probe[0].split()[1:])
    if fields["mode"] != mode or int(fields["nodes"]) <= 0 or int(fields["rejected"]) != 0:
        raise ValueError(f"Unexpected precision probe summary: {fields}")
    if f"base = '{KERNELS[mode]}'" not in log:
        raise ValueError(f"The expected Metal matrix kernel was not selected for {mode}")
    return dict(first=int(fields["first"]), ms=float(fields["prefill_ms"]), nodes=int(fields["nodes"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("lwie", "llama-probe", "model", "ids", "out"):
        parser.add_argument("--"+name, type=Path, required=True)
    parser.add_argument("--lwie-prefill", choices=("hybrid", "fp16"), default="hybrid")
    args = parser.parse_args()
    with exclusive_run():
        run(args)


def run(args):
    engine_names = {p.name for p in (args.lwie, args.lwie.resolve(), args.llama_probe, args.llama_probe.resolve())}
    opts = dict(os.environ, LWIE_PREFILL=args.lwie_prefill)
    for flag in ("GGML_METAL_TENSOR_DISABLE", "GGML_METAL_TENSOR_ENABLE", "LWIE_KV_SHARING"):
        opts.pop(flag, None)
    ids = read_ids(args.ids)
    args.out.mkdir(parents=True, exist_ok=False)
    first = None
    continuation = None
    rows = []
    for i, order in enumerate(ORDERS, 1):
        row = {}
        for mode in order:
            verify_idle(engine_names)
            exe = args.lwie if mode == "lwie" else args.llama_probe
            argv = [str(exe.resolve()), str(args.model.resolve())]
            if mode == "lwie":
                argv += ["--ids", ",".join(map(str, ids)), "--max-tokens", "21"]
            else:
                argv += [str(args.ids.resolve()), mode]
            target = args.out / f"{mode}-{i}.log"
            with target.open("wb") as stream:
                subprocess.run(argv, env=opts, stdout=stream, stderr=subprocess.STDOUT, timeout=220, check=True)
            log = target.read_text()
            result = verify_lwie(log, ids) if mode == "lwie" else verify_llama(log, mode)
            if result["ms"] <= 0 or not math.isfinite(result["ms"]):
                raise ValueError(f"Invalid timing in {target}")
            first = result["first"] if first is None else first
            if result["first"] != first:
                raise ValueError(f"Different first token in {target}")
            if mode == "lwie":
                output = (result.pop("continuation"), result.pop("output_hex"))
                continuation = output if continuation is None else continuation
                if output != continuation:
                    raise ValueError(f"LWIE continuation differs in {target}")
            row[mode] = result
            print(f"{i} {mode:7s} {result['ms']:.2f} ms, token {first}", flush=True)
        rows.append(row)
        (args.out / "partial.json").write_text(json.dumps(rows, indent=2)+"\n")
    summary = dict(input_tokens=len(ids), first_id=first, runs=rows, lwie_prefill=args.lwie_prefill,
                   median_ms={mode: statistics.median(row[mode]["ms"] for row in rows) for mode in ORDERS[0]})
    (args.out / "summary.json").write_text(json.dumps(summary, indent=2)+"\n")


if __name__ == "__main__":
    main()
