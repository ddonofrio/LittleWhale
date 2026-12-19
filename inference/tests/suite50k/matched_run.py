#!/usr/bin/env python3
"""Run complete fixed-count plain greedy pairs, alternating engine order across repetitions."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from collections import defaultdict

import matched
import runner
import suite


RSS = re.compile(r"^\s*(\d+)\s+maximum resident set size\s*$", re.MULTILINE)
FOOTPRINT = re.compile(r"^\s*(\d+)\s+peak memory footprint\s*$", re.MULTILINE)
LWIE_SETTINGS = {
    "LWIE_PREFILL", "LWIE_PREFILL_WIDTH", "LWIE_PREFILL_ATTENTION",
    "LWIE_KV_SHARING", "LWIE_ATTENTION_MATRIX", "LWIE_CHUNKED_READER", "LWIE_FIRST_PROJECTION_CACHE",
}
OBSERVE_MEMORY = """before=$1
after=$2
shift 2
observe() {
    /usr/bin/vm_stat
    /usr/bin/memory_pressure -Q
}
observe > "$before"
/usr/bin/time -l "$@"
observe > "$after"
"""


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def write(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n")


def identify_machine():
    def system(*args):
        return subprocess.check_output(args, text=True).strip()

    return dict(chip=system("sysctl", "-n", "machdep.cpu.brand_string"),
                memory=int(system("sysctl", "-n", "hw.memsize")),
                os=system("sw_vers", "-buildVersion"))


def stamp(path):
    stat = path.stat()
    return stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns


def prompt_files(case, scale):
    root = runner.WORK / scale / "prompts"
    prompts = [root / f"{suite.prompt_name(*pair)}.ids.json" for pair in suite.CASES[case]]
    ids = [json.loads(path.read_text()) for path in prompts]
    if any(not matched.valid_ids(request, suite.SCALES[scale]) for request in ids):
        raise ValueError(f"{case} has the wrong number or type of prompt IDs")
    return prompts, ids


def measured_run(argv, log, raw, rep, capacity, reference=None):
    before = log.with_suffix(".before.log")
    after = log.with_suffix(".after.log")
    command = ["/bin/sh", "-ec", OBSERVE_MEMORY, "matched-memory", str(before), str(after), *map(str, argv)]
    runner.locked(command, log)
    outputs = json.loads(raw.read_text())
    usage = log.read_text(errors="replace")
    rss = RSS.findall(usage)
    footprint = FOOTPRINT.findall(usage)
    context = outputs["context"]
    if len(rss) != 1 or len(footprint) != 1 or context["n_ctx_seq"] != capacity or context["n_seq_max"] != 2:
        raise ValueError(f"missing memory diagnostics or wrong context in {raw}")
    if reference and any(context[key] != reference[key] for key in ("n_batch", "n_ubatch")):
        raise ValueError(f"stock batching did not match the recorded settings in {raw}")
    return dict(outputs, rep=rep, peak_rss_bytes=int(rss[0]), peak_footprint_bytes=int(footprint[0]),
                argv=list(map(str, argv)), memory_before=str(before), memory_after=str(after),
                raw=str(raw), log=str(log))


def run_case(args, case, model_hash, machine):
    output = args.out / case
    output.mkdir()
    prompts, ids = prompt_files(case, args.scale)
    prompt_stamps = {p: stamp(p) for p in prompts}
    schedule = dict(schedule="interleaved", n_batch=args.n_batch, n_ubatch=args.n_ubatch)
    workload = dict(case=case, test_set=sorted(args.case), scale=args.scale, mode="plain",
                    setting=suite.SETTINGS["greedy"], concurrency=2, ignore_eos=True,
                    clock=matched.CLOCK, model_sha256=model_hash, prompt_sha256=[digest(p) for p in prompts],
                    capacity=args.capacity, inputs=[len(i) for i in ids], output=args.output,
                    machine=machine, reference_schedule=schedule)
    if any(n + args.output > args.capacity for n in workload["inputs"]):
        raise ValueError("input and output exceed per-sequence capacity")
    env = [flag for key in sorted(os.environ) if key.startswith("LWIE_") for flag in ("-u", key)]
    lwie_env = dict(LWIE_PREFILL="fp16")
    lwie_env.update(args.lwie_env)
    records = defaultdict(list)
    paths = dict(llama=args.stock, lwie=args.lwie, model=args.model)
    stamps = {key: stamp(value) for key, value in paths.items()}
    for rep in range(1, args.reps + 1):
        for engine in ("llama", "lwie") if rep % 2 else ("lwie", "llama"):
            raw = output / f"{engine}-{rep}.raw.json"
            log = output / f"{engine}-{rep}.log"
            if engine == "llama":
                config = output / f"{engine}-{rep}.config.json"
                write(config, dict(ids_a=str(prompts[0]), ids_b=str(prompts[1]), n_ctx=2 * args.capacity,
                                   capacity=args.capacity, n_predict=args.output, setting=workload["setting"],
                                   warm_ids=ids[0][:2], out=str(raw), **schedule))
                argv = [args.stock, "matched", args.model, config]
            else:
                argv = ["/usr/bin/env", *env, *(f"{key}={value}" for key, value in sorted(lwie_env.items())),
                        args.lwie, args.model, *prompts, args.capacity, args.output, raw]
            print(f"{case} {engine} repetition {rep} → {raw}", flush=True)
            result = measured_run(argv, log, raw, rep, args.capacity, schedule if engine == "llama" else None)
            records[engine].append(result)
            if (any(stamp(value) != stamps[key] for key, value in paths.items()) or
                    any(stamp(path) != old for path, old in prompt_stamps.items())):
                raise ValueError("input, model or executable changed during the experiment")
    combined = []
    for engine, build, active in (("llama", args.stock_build, schedule), ("lwie", args.lwie_build, lwie_env)):
        path = output / f"{engine}.json"
        combined.append((path, dict(engine=engine, workload=workload, build=build, evidence=str(path),
                                    active_settings=active, executable_sha256=digest(paths[engine]),
                                    runs=records[engine])))
    return combined


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="new directory for this experiment")
    parser.add_argument("--stock", type=Path, required=True)
    parser.add_argument("--lwie", type=Path, required=True)
    parser.add_argument("--stock-build", required=True, help="stock revision and exact build configuration")
    parser.add_argument("--lwie-build", required=True, help="LWIE revision and exact build configuration")
    parser.add_argument("--lwie-env", action="append", default=[], type=lambda v: v.split("=", 1),
                        help="additional LWIE environment entry (NAME=VALUE)")
    parser.add_argument("--model", default=runner.MODEL, type=Path)
    parser.add_argument("--scale", choices=suite.SCALES, default="full")
    parser.add_argument("--case", choices=suite.CASES, action="append", default=None)
    parser.add_argument("--capacity", type=int, default=51200)
    parser.add_argument("--output", type=int, default=suite.N_PREDICT)
    parser.add_argument("--reps", type=int, default=3)
    parser.add_argument("--n-batch", type=int, default=2048)
    parser.add_argument("--n-ubatch", type=int, default=512)
    args = parser.parse_args()
    args.case = args.case or ["coding-new"]
    if len(set(args.case)) != len(args.case):
        parser.error("each case can be specified only once")
    if args.reps < 3 or args.output < 2:
        parser.error("at least three repetitions and two output tokens are required")
    if not 0 < args.n_ubatch <= args.n_batch:
        parser.error("stock n-ubatch must be positive and no larger than n-batch")
    if any(len(pair) != 2 or pair[0] not in LWIE_SETTINGS for pair in args.lwie_env):
        parser.error("extra LWIE settings must use NAME=VALUE for one of " + ", ".join(sorted(LWIE_SETTINGS)))
    for key in ("out", "stock", "lwie", "model"):
        setattr(args, key, getattr(args, key).resolve())
    args.out.mkdir(parents=True)
    hash_log = args.out / "model-sha256.log"
    stamp_before = stamp(args.model)
    runner.locked(["/usr/bin/shasum", "-a", "256", str(args.model)], hash_log)
    if stamp(args.model) != stamp_before:
        raise ValueError("model changed while it was being hashed")
    model_hash = hash_log.read_text().split()[0]
    machine = identify_machine()
    results = []
    for case in args.case:
        results.extend(run_case(args, case, model_hash, machine))
        if stamp(args.model) != stamp_before:
            raise ValueError("model no longer matches the recorded SHA-256")
    for path, result in results:
        write(path, result)


if __name__ == "__main__":
    main()
