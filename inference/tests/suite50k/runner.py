#!/usr/bin/env python3
"""Run the two-request, 50,000-token suite on an engine and keep its results.

Steps, each a subcommand; files go under .build/lwie/suite50k/<scale>/:
  prompts    build every prompt of the suite (deterministic) into prompts/<context>--<request>.json
  prefill    process a case's two prompts (together, and each alone) and keep the processed state
  generate   generate from the kept state in one sampling setting: both requests together and each
             alone, three repetitions in rotated order
  summarize  gather every result into reference.json, with what each output is

Every run that loads the model takes the machine lock for that run only
(lockf -k .build/lwie/machine.lock) and checks first that the machine is on AC power and that no
other inference process is alive. Scale "small" (2,000-ID prompts) rehearses the pipeline cheaply.

The engine is behind ENGINES: a class with prefill(config, log) and generate(config, log) that
writes the result JSON named in config["out"]. Only stock llama.cpp (suite_probe.cpp) is there now;
another engine is added by writing the same two methods with the same config and result format.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys

import suite

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WORK = ROOT / ".build/lwie/suite50k"
LOCK = ROOT / ".build/lwie/machine.lock"
MODEL = Path("/Users/diego/.cache/huggingface/hub/models--Tesslate--OmniCoder-9B-GGUF/snapshots/"
             "c06117a99179f36962d782946970726b9fc9e533/omnicoder-9b-q8_0.gguf")
PROBE = WORK / "bin/suite-probe"
BUSY = re.compile(r"(^|/)(lwie(-suite|-[0-9a-f]+)?|llama-(cli|completion|server|speculative|speculative-simple|bench)"
                  r"|suite-probe(-matched)?|llama-generation-probe|llama-prefill-probe)$")


# ------------------------------------------------------------------------------------------ machine

def guard(argv):
    """Inside the lock: refuse to measure on battery or beside another inference process, then exec."""
    power = subprocess.check_output(["pmset", "-g", "batt"], text=True).splitlines()[0]
    if "AC Power" not in power:
        sys.exit("not on AC power")
    procs = subprocess.check_output(["ps", "-axo", "pid=,command="], text=True)
    busy = []
    for line in procs.splitlines():
        fields = line.split()
        if len(fields) < 2 or int(fields[0]) == os.getpid():
            continue
        if BUSY.search(fields[1]) and fields[2:3] != ["chat"]:  # the vocabulary-only tokenizer is light
            busy.append(line[:160])
    if busy:
        sys.exit("another inference process is alive: " + "; ".join(busy))
    os.execv(argv[0], argv)


def locked(argv, log):
    """One lock hold for one run; stderr and stdout of the run go to log."""
    cmd = ["lockf", "-k", str(LOCK), sys.executable, str(HERE / "runner.py"), "guard", "--", *argv]
    with open(log, "wb") as stream:
        done = subprocess.run(cmd, stdout=stream, stderr=subprocess.STDOUT)
    if done.returncode != 0:
        raise RuntimeError(f"run failed ({done.returncode}), see {log}")


class LlamaProbe:
    name = "llama.cpp b13368"

    def __init__(self, probe=PROBE, model=MODEL):
        self.probe, self.model = Path(probe), Path(model)

    def prefill(self, config, log):
        locked([str(self.probe), "prefill", str(self.model), str(config)], log)

    def generate(self, config, log):
        locked([str(self.probe), "generate", str(self.model), str(config)], log)


ENGINES = {"llama": LlamaProbe}


# ---------------------------------------------------------------------------------------- tokenizer

class Tokenizer:
    """The reference engine's own template and tokenizer (suite-probe chat, vocabulary only)."""

    def __init__(self, probe=PROBE, model=MODEL):
        self.proc = subprocess.Popen([str(probe), "chat", str(model)], stdin=subprocess.PIPE,
                                     stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)

    def ask(self, **req):
        self.proc.stdin.write(json.dumps(req) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        if not line:
            raise RuntimeError("tokenizer process ended")
        return json.loads(line)

    def tokenize(self, text):
        return self.ask(op="tokenize", text=text)["ids"]

    def detokenize(self, ids):
        return self.ask(op="detokenize", ids=ids)["text"]

    def chat(self, content, tools=()):
        return self.ask(op="chat", content=content, tools=list(tools))

    def close(self):
        self.proc.stdin.close()
        self.proc.wait()


# ------------------------------------------------------------------------------------------ prompts

def source_texts(context, target):
    """(text, files) of a context, long enough for `target` IDs; files carry offsets for code."""
    spec = suite.CONTEXTS[context]
    if spec["kind"] == "prose":
        raw = (WORK / "sources/pg2000.txt").read_bytes()
        if hashlib.sha256(raw).hexdigest() != suite.GUTENBERG_SHA256:
            raise RuntimeError("pg2000.txt differs from the copy the suite was built on")
        text = suite.prose_context(raw.decode("utf-8"), spec["marker"])
        return text[:target * 8], []
    names = suite.code_files(os.listdir(suite.PYTHON_LIB), spec["start"])
    files, size = [], 0
    for name in names:
        source = Path(suite.PYTHON_LIB, name).read_text(encoding="utf-8")
        files.append((name, source))
        size += len(source)
        if size > target * 6:
            break
    text = suite.code_context(files)
    with_offsets, offset = [], 0
    for name, source in files:
        header = f"# File: {name}\n"
        with_offsets.append((name, source.rstrip(), offset + len(header)))
        offset += len(suite.code_context([(name, source)]))
    return text, with_offsets


def build_prompt(tok, context, request, target, cache):
    if context not in cache:
        text, files = source_texts(context, target)
        ids = tok.tokenize(text)
        if len(ids) < target + 1000:
            raise RuntimeError(f"{context}: only {len(ids)} IDs of source")
        cache[context] = (ids, files)
    ctx_ids, files = cache[context]
    spec = suite.REQUESTS[request]
    tools = [suite.WRITE_FILE_TOOL] if spec["tools"] else []
    edit = None
    if request == "edit":
        chars = len(tok.detokenize(ctx_ids[:target]))
        edit = suite.pick_edit(files, chars, min_lines=60 if target >= 20_000 else 15)
        text = suite.edit_request(edit)
    else:
        text = spec["text"]
    texts = {}

    def content(n):
        if n not in texts:
            texts[n] = tok.detokenize(ctx_ids[:n]) + "\n\n" + text
        return texts[n]

    def total_of(n):
        body = content(n)
        if "�" in body:  # the cut splits a character
            return -1
        return len(tok.chat(body, tools)["ids"])

    n = suite.cut_to_length(total_of, len(ctx_ids), target)
    rendered = tok.chat(content(n), tools)
    if edit and edit["end_offset"] > len(content(n)):
        raise RuntimeError("the edited function is not inside the cut context")
    return dict(name=suite.prompt_name(context, request), context=context, request=request, target=target,
                n_context_ids=n, n_ids=len(rendered["ids"]), request_text=text, tools=tools, edit=edit,
                content_sha256=hashlib.sha256(content(n).encode()).hexdigest(),
                files=[f[0] for f in files] if files else None,
                generation_prompt=rendered["generation_prompt"], parts=rendered["parts"],
                ids=rendered["ids"]), rendered["prompt"]


def cmd_prompts(args):
    target = suite.SCALES[args.scale]
    out = WORK / args.scale / "prompts"
    out.mkdir(parents=True, exist_ok=True)
    tok, cache = Tokenizer(), {}
    pairs = sorted({pair for case in suite.CASES.values() for pair in case} |
                   {(c, r) for c, r in (args.extra or [])})
    try:
        for context, request in pairs:
            meta, prompt = build_prompt(tok, context, request, target, cache)
            (out / f"{meta['name']}.json").write_text(json.dumps(meta) + "\n")
            (out / f"{meta['name']}.txt").write_text(prompt)
            (out / f"{meta['name']}.ids.json").write_text(json.dumps(meta["ids"]) + "\n")
            print(f"{meta['name']}: {meta['n_ids']} IDs ({meta['n_context_ids']} of context)", flush=True)
    finally:
        tok.close()
    a = set(cache.get("code-a", ([], []))[1] and [f[0] for f in cache["code-a"][1]])
    b = set(cache.get("code-b", ([], []))[1] and [f[0] for f in cache["code-b"][1]])
    if a & b:
        raise RuntimeError(f"code-a and code-b share files: {sorted(a & b)}")


# -------------------------------------------------------------------------------------------- runs

def case_prompts(scale, case):
    pairs = suite.CASES[case]
    return [json.loads((WORK / scale / "prompts" / f"{suite.prompt_name(c, r)}.json").read_text()) for c, r in pairs]


def n_ctx_for(scale):
    return 2 * (suite.SCALES[scale] + suite.N_PREDICT)


def cmd_prefill(args):
    case_dir = WORK / args.scale / args.case
    state = case_dir / "state"
    state.mkdir(parents=True, exist_ok=True)
    a, b = case_prompts(args.scale, args.case)
    config = dict(n_ctx=n_ctx_for(args.scale), n_batch=args.n_batch, n_ubatch=args.n_ubatch,
                  ids_a=str(WORK / args.scale / "prompts" / f"{a['name']}.ids.json"),
                  ids_b=str(WORK / args.scale / "prompts" / f"{b['name']}.ids.json"),
                  state_dir=str(state) if args.keep_state else "",
                  phases=[dict(kind=k.split(":")[0], mode=(k.split(":") + [args.mode])[1])
                          for k in args.phases.split(",")],
                  out=str(case_dir / f"prefill-{args.tag}.json"))
    path = case_dir / f"prefill-{args.tag}.config.json"
    path.write_text(json.dumps(config, indent=1) + "\n")
    log = case_dir / f"prefill-{args.tag}.log"
    ENGINES[args.engine]().prefill(path, log)
    result = json.loads(Path(config["out"]).read_text())
    text = log.read_text(errors="replace")
    result.update(engine=args.engine, case=args.case, scale=args.scale, prompts=[a["name"], b["name"]],
                  memory=suite.memory_from_log(text), context_log=suite.context_lines(text), config=config)
    Path(config["out"]).write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps(summarize_prefill(result), indent=1))


def rotated(kinds, reps):
    runs = []
    for rep in range(reps):
        order = kinds[rep % len(kinds):] + kinds[:rep % len(kinds)]
        runs += [dict(kind=k, rep=rep + 1) for k in order]
    return runs


def cmd_generate(args):
    case_dir = WORK / args.scale / args.case
    a, b = case_prompts(args.scale, args.case)
    setting = dict(suite.SETTINGS[args.setting])
    config = dict(n_ctx=n_ctx_for(args.scale), state_dir=str(case_dir / "state"), n_prompt_a=a["n_ids"],
                  n_prompt_b=b["n_ids"], n_predict=args.n_predict, setting=setting,
                  runs=rotated(args.runs.split(","), args.reps),
                  out=str(case_dir / f"generate-{args.setting}{args.suffix}.json"))
    if args.watch:
        config["watch"] = json.loads(args.watch)
    path = case_dir / f"generate-{args.setting}{args.suffix}.config.json"
    path.write_text(json.dumps(config, indent=1) + "\n")
    log = case_dir / f"generate-{args.setting}{args.suffix}.log"
    ENGINES[args.engine]().generate(path, log)
    result = json.loads(Path(config["out"]).read_text())
    text = log.read_text(errors="replace")
    result.update(engine=args.engine, case=args.case, scale=args.scale, prompts=[a["name"], b["name"]],
                  memory=suite.memory_from_log(text), config=config)
    Path(config["out"]).write_text(json.dumps(result, indent=1) + "\n")
    summary = summarize_generation(result)
    for kind, s in summary.items():
        print(kind, {k: round(v["per_request_tok_s"]["median"], 2) for k, v in s["windows"].items()},
              "identical" if s["repeats_identical"] else "DIFFERENT", flush=True)


def cmd_server(args):
    """One llama-server run (server_run.py) under one lock hold; its result is summarized at once."""
    case_dir = WORK / args.scale / args.case
    case_dir.mkdir(parents=True, exist_ok=True)
    out = case_dir / f"server-{args.setting}-{args.tag}.json"
    locked([sys.executable, str(HERE / "server_run.py"), "--scale", args.scale, "--case", args.case,
            "--setting", args.setting, "--out", str(out), "--", *args.extra], str(out) + ".log")
    print(json.dumps(summarize_server(json.loads(out.read_text())), indent=1))


# ------------------------------------------------------------------------------------------ summary

def summarize_server(raw):
    """Client-clock figures of one server run: first token of each request, rates after it."""
    requests = raw["requests"]
    out = dict(first_token_ms=[r["token_times_ms"][0][1] for r in requests], requests=[])
    out["both_first_token_ms"] = max(out["first_token_ms"])
    for r in requests:
        times = r["token_times_ms"]
        t1 = times[0][1]
        windows = {}
        for k in suite.WINDOWS:
            reached = next((t for n, t in times if n >= k), None)
            if reached is not None and reached > t1:
                windows[str(k)] = dict(per_request_tok_s=(k - 1) / ((reached - t1) / 1000))
        t = r.get("timings") or {}
        entry = dict(prompt=r["prompt"], n=len(r["ids"]), windows=windows,
                     server_prompt_ms=t.get("prompt_ms"), server_predicted_per_second=t.get("predicted_per_second"))
        if t.get("draft_n"):
            entry.update(draft_n=t["draft_n"], draft_n_accepted=t["draft_n_accepted"],
                         acceptance=t["draft_n_accepted"] / t["draft_n"])
        out["requests"].append(entry)
    # both requests together, while both generate: tokens of both after their first, over the common span
    end = min(r["token_times_ms"][-1][1] for r in requests)
    start = out["both_first_token_ms"]
    each = [sum(1 for n, t in _per_token(r["token_times_ms"]) if start < t <= end) for r in requests]
    counted = sum(each)
    if end > start:
        for entry, n in zip(out["requests"], each):
            entry["tok_s_while_both_generate"] = n / ((end - start) / 1000)
    out["aggregate_tok_s_while_both_generate"] = counted / ((end - start) / 1000) if end > start else None
    return out


def _per_token(times):
    """(n, t) per chunk -> one (index, t) per token, a chunk's tokens all at the chunk's time."""
    prev = 0
    for n, t in times:
        for i in range(prev, n):
            yield i, t
        prev = n



def summarize_prefill(raw):
    out = {}
    keys = []
    for p in raw["phases"]:
        key = p["kind"] if p.get("mode", "interleaved") == "interleaved" else f"{p['kind']}:{p['mode']}"
        if key not in keys:
            keys.append(key)
    for key in keys:
        phases = [p for p in raw["phases"] if (p["kind"] if p.get("mode", "interleaved") == "interleaved"
                                               else f"{p['kind']}:{p['mode']}") == key]
        out[key] = dict(
            both_first_token_ms=suite.spread([max(p["first_token_ms"]) for p in phases]),
            first_token_ms_each=[p["first_token_ms"] for p in phases],
            tok_s=suite.spread([p["tokens"] / (p["total_ms"] / 1000) for p in phases]),
            tokens=phases[0]["tokens"])
    return out


def summarize_generation(raw):
    out = {}
    for kind in ("pair", "alone-a", "alone-b"):
        runs = [r for r in raw["runs"] if r["kind"] == kind]
        if not runs:
            continue
        n_seqs = len(runs[0]["seqs"])
        windows = {}
        per_run = [suite.window_rates(r["step_ms"], n_seqs) for r in runs]
        for k in per_run[0]:
            windows[k] = dict(per_request_tok_s=suite.spread([w[k]["per_request_tok_s"] for w in per_run]),
                              aggregate_tok_s=suite.spread([w[k]["aggregate_tok_s"] for w in per_run]))
        identical = all(r["seqs"][i]["ids"] == runs[0]["seqs"][i]["ids"] for r in runs for i in range(n_seqs))
        entry = dict(windows=windows, repeats_identical=identical, reps=len(runs),
                     sample_ms_per_step=suite.spread([statistics.mean(r["sample_ms"]) for r in runs]),
                     decode_ms_per_step=suite.spread([statistics.mean(r["decode_ms"]) for r in runs]))
        perf = [s.get("perf_sampler") for r in runs for s in r["seqs"] if s.get("perf_sampler")]
        if perf:
            entry["perf_sampler_ms_per_token"] = suite.spread([p["t_sample_ms"] / max(1, p["n_sample"]) for p in perf])
        out[kind] = entry
    return out


def describe_output(ids, tok):
    loop = suite.first_loop(ids)
    text = tok.detokenize(ids)
    think_end = text.find("</think>")
    return dict(n=len(ids), first_eos=suite.first_eos(ids), loop_start=loop[0] if loop else None,
                loop_period=loop[1] if loop else None, has_tool_call="<tool_call>" in text,
                thinking_closed_at_char=think_end if think_end >= 0 else None, text=text)


def cmd_summarize(args):
    base = WORK / args.scale
    tok = Tokenizer()
    reference = dict(engine=LlamaProbe.name, model=str(MODEL), scale=args.scale, n_predict=suite.N_PREDICT,
                     settings=suite.SETTINGS, cases={})
    try:
        for case in suite.CASES:
            case_dir = base / case
            if not case_dir.is_dir():
                continue
            entry = dict(prompts=[], prefill={}, generation={}, outputs={})
            prompts = case_prompts(args.scale, case)
            for p in prompts:
                entry["prompts"].append({k: p[k] for k in ("name", "n_ids", "n_context_ids", "request_text", "edit")})
            for f in sorted(case_dir.glob("prefill-*.json")):
                if f.name.endswith(".config.json"):
                    continue
                raw = json.loads(f.read_text())
                entry["prefill"][f.stem] = dict(summary=summarize_prefill(raw), memory=raw.get("memory"),
                                                context=raw.get("context"), context_log=raw.get("context_log"),
                                                n_batch=raw["config"].get("n_batch"),
                                                n_ubatch=raw["config"].get("n_ubatch"))
            for f in sorted(case_dir.glob("generate-*.json")):
                if f.name.endswith(".config.json"):
                    continue
                raw = json.loads(f.read_text())
                entry["generation"][f.stem] = dict(setting=raw["setting"], summary=summarize_generation(raw),
                                                   memory=raw.get("memory"))
                outputs = {}
                for r in raw["runs"]:
                    if r["rep"] != 1:
                        continue
                    for s in r["seqs"]:
                        key = f"{r['kind']}/seq{s['seq']}"
                        outputs[key] = describe_output(s["ids"], tok)
                        content = suite.tool_content(outputs[key]["text"])
                        outputs[key]["tool_content_chars"] = len(content) if content is not None else None
                        if prompts[s["seq"]]["request"] == "license" and content is not None:
                            gpl = (WORK / "sources/gpl-3.0.md").read_text()
                            outputs[key]["vs_gpl3"] = suite.follow_reference(content, gpl)
                        (case_dir / f"output-{f.stem}-{r['kind']}-seq{s['seq']}.txt").write_text(outputs[key]["text"])
                ids = {(r["kind"], s["seq"]): s["ids"] for r in raw["runs"] if r["rep"] == 1 for s in r["seqs"]}
                for seq, alone in ((0, "alone-a"), (1, "alone-b")):
                    if ("pair", seq) in ids and (alone, seq) in ids:
                        outputs[f"pair/seq{seq}"]["first_difference_vs_alone"] = suite.first_difference(
                            ids[("pair", seq)], ids[(alone, seq)])
                for o in outputs.values():
                    o.pop("text")
                entry["outputs"][f.stem] = outputs
            entry["server"] = {}
            for f in sorted(case_dir.glob("server-*.json")):
                raw = json.loads(f.read_text())
                plain = case_dir / f"server-{raw['setting']['name']}-plain.json"
                summary = summarize_server(raw)
                if plain.exists() and plain != f:
                    other = json.loads(plain.read_text())["requests"]
                    summary["first_difference_vs_server_plain"] = [
                        suite.first_difference(a["ids"], b["ids"]) for a, b in zip(raw["requests"], other)]
                entry["server"][f.stem] = dict(argv=raw["argv"][1:], setting=raw["setting"], summary=summary)
            reference["cases"][case] = entry
    finally:
        tok.close()
    (base / "reference.json").write_text(json.dumps(reference, indent=1) + "\n")
    print(f"wrote {base / 'reference.json'}")


def main():
    if len(sys.argv) > 2 and sys.argv[1] == "guard" and sys.argv[2] == "--":
        guard(sys.argv[3:])
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="step", required=True)
    p = sub.add_parser("prompts")
    p.add_argument("--scale", choices=suite.SCALES, default="full")
    p.add_argument("--extra", type=lambda v: tuple(v.split(":")), nargs="*", help="context:request pairs")
    p = sub.add_parser("prefill")
    p.add_argument("--scale", choices=suite.SCALES, default="full")
    p.add_argument("--case", choices=suite.CASES, required=True)
    p.add_argument("--phases", default="pair", help="kinds (pair, alone-a, alone-b), each optionally :mode")
    p.add_argument("--mode", choices=("interleaved", "sequential"), default="interleaved")
    p.add_argument("--n-batch", type=int, default=2048)
    p.add_argument("--n-ubatch", type=int, default=512)
    p.add_argument("--keep-state", action="store_true")
    p.add_argument("--tag", required=True)
    p.add_argument("--engine", choices=ENGINES, default="llama")
    p = sub.add_parser("generate")
    p.add_argument("--scale", choices=suite.SCALES, default="full")
    p.add_argument("--case", choices=suite.CASES, required=True)
    p.add_argument("--setting", choices=suite.SETTINGS, required=True)
    p.add_argument("--runs", default="pair,alone-a,alone-b")
    p.add_argument("--reps", type=int, default=3)
    p.add_argument("--n-predict", type=int, default=suite.N_PREDICT)
    p.add_argument("--suffix", default="")
    p.add_argument("--watch", help='JSON {"seq", "first", "last", "k"}: record the top k logits at those indices')
    p.add_argument("--engine", choices=ENGINES, default="llama")
    p = sub.add_parser("server")
    p.add_argument("--scale", choices=suite.SCALES, default="full")
    p.add_argument("--case", choices=suite.CASES, required=True)
    p.add_argument("--setting", choices=suite.SETTINGS, required=True)
    p.add_argument("--tag", required=True)
    p.add_argument("extra", nargs="*", help="llama-server arguments, after --")
    p = sub.add_parser("summarize")
    p.add_argument("--scale", choices=suite.SCALES, default="full")
    args = parser.parse_args()
    dict(prompts=cmd_prompts, prefill=cmd_prefill, generate=cmd_generate, server=cmd_server,
         summarize=cmd_summarize)[args.step](args)


if __name__ == "__main__":
    main()
