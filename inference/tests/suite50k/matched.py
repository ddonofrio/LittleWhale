#!/usr/bin/env python3
"""Compare complete, clock-aligned engine runs and write the two Markdown reports."""
import argparse
from datetime import date
import json
import math
from pathlib import Path
import re
import statistics


CLOCK = "engine-pair-v1"
SCOPES = ("A", "B", "pair")
SHA256 = re.compile(r"[0-9a-f]{64}")
HISTORY_DECISIONS = ("measured", "retained", "regression")
METRICS = {
    "input_tokens": ("prompt", "tokens", "fixed"),
    "output_tokens": ("end-to-end", "tokens", "fixed"),
    "prefill_ms": ("prompt", "ms", "lower"),
    "prefill_tps": ("prompt", "tokens/s", "higher"),
    "ttft_ms": ("first token", "ms", "lower"),
    "generation_ms": ("generation", "ms", "lower"),
    "generation_ms_per_token": ("generation", "ms/token", "lower"),
    "generation_tps": ("generation", "tokens/s", "higher"),
    "active_generation_tps": ("shared generation", "tokens/s", "higher"),
    "end_to_end_ms": ("end-to-end", "ms", "lower"),
    "peak_rss_bytes": ("process lifetime", "bytes", "lower"),
}


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def valid_ids(ids, count):
    return (isinstance(ids, list) and len(ids) == count and
            all(type(token) is int and token >= 0 for token in ids))


def deviation(values):
    center = statistics.median(values)
    return max(abs(value - center) for value in values)


def timing_metrics(n_input, n_output, prefill, first, generated, end):
    return dict(input_tokens=n_input, output_tokens=n_output, prefill_ms=prefill,
                prefill_tps=n_input * 1000 / prefill, ttft_ms=first,
                generation_ms=generated, generation_ms_per_token=generated / n_output,
                generation_tps=n_output * 1000 / generated, end_to_end_ms=end)


def metrics(workload, run):
    """Use one engine-native epoch. Prefill intervals include any scheduling between batches."""
    reqs = run["requests"]
    if len(reqs) != 2:
        raise ValueError("two request clocks required")
    inputs = workload["inputs"]
    n_output = workload["output"]
    n_after_first = n_output - 1
    ready = max(req["first_ms"] for req in reqs)
    result = {}
    for scope, n_input, req in zip(SCOPES, inputs, reqs):
        start, logits, first, last = (req[k] for k in (
            "prefill_start_ms", "prefill_end_ms", "first_ms", "last_ms"))
        if any(type(t) not in (int, float) or not math.isfinite(t) for t in (start, logits, first, last)):
            raise ValueError("invalid timestamps")
        if not (0 <= start < logits <= first <= ready < last):
            raise ValueError("out-of-order timestamps")
        result[scope] = timing_metrics(n_input, n_after_first, logits - start, first, last - first, last)
        result[scope]["output_tokens"] = n_output
        result[scope]["active_generation_tps"] = n_after_first * 1000 / (last - ready)
    end = max(req["last_ms"] for req in reqs)
    prefill_end = max(req["prefill_end_ms"] for req in reqs)
    pair = timing_metrics(sum(inputs), 2 * n_after_first, prefill_end, ready, end - ready, end)
    pair.update(output_tokens=2 * n_output, peak_rss_bytes=run["peak_rss_bytes"])
    if any(not positive(value) for values in (*result.values(), pair) for value in values.values()):
        raise ValueError("invalid measurement")
    result["pair"] = pair
    return result


def validated_pair(control, candidate, plan):
    """Validate metadata and full outputs before examining timings."""
    try:
        if control["engine"] not in ("llama", "lwie") or candidate["engine"] != "lwie":
            return "invalid engine roles"
        workload = control["workload"]
        if workload != candidate["workload"]:
            return "different workloads, settings, machine, clocks or test set"
        keys = ("case", "scale", "mode", "setting", "model_sha256", "prompt_sha256", "machine",
                "capacity", "inputs", "test_set", "reference_schedule")
        if any(not workload.get(key) for key in keys):
            return "missing workload metadata"
        if workload["clock"] != CLOCK or workload["concurrency"] != 2 or workload["ignore_eos"] is not True:
            return "unsupported measurement protocol"
        hashes = workload["prompt_sha256"]
        if (not SHA256.fullmatch(workload["model_sha256"]) or not isinstance(hashes, list) or len(hashes) != 2 or
                any(not SHA256.fullmatch(h) for h in hashes)):
            return "missing or invalid model and prompt hashes"
        count = workload["output"]
        capacity = workload["capacity"]
        inputs = workload["inputs"]
        test_set = workload["test_set"]
        if (type(count) is not int or count < 2 or type(capacity) is not int or capacity <= 0 or len(inputs) != 2 or
                any(type(n) is not int or n <= 0 or n + count > capacity for n in inputs) or
                not isinstance(test_set, list) or test_set != sorted(set(test_set)) or workload["case"] not in test_set):
            return "invalid input, output, capacity or test set"
        schedule = workload["reference_schedule"]
        if (schedule["schedule"] != "interleaved" or type(schedule["n_ubatch"]) is not int or
                type(schedule["n_batch"]) is not int or not 0 < schedule["n_ubatch"] <= schedule["n_batch"]):
            return "invalid stock batching protocol"
        reps = plan["repetitions"]
        if type(reps) is not int or reps < 3:
            return "at least three planned repetitions are required"
        for engine in (control, candidate):
            if not all(engine.get(key) for key in ("engine", "build", "evidence")):
                return "missing engine provenance"
            if sorted(run["rep"] for run in engine["runs"]) != list(range(1, reps + 1)):
                return "missing, duplicate or unequal repetitions"
        a, b = [sorted(engine["runs"], key=lambda run: run["rep"]) for engine in (control, candidate)]
        for old, new in zip(a, b):
            for side in (old, new):
                if len(side["output_ids"]) != 2 or any(not valid_ids(ids, count) for ids in side["output_ids"]):
                    return "incomplete output token sequences"
            for scope, x, y in zip(SCOPES, old["output_ids"], new["output_ids"]):
                if x != y:
                    idx = next(i for i, (u, v) in enumerate(zip(x, y)) if u != v)
                    return f"token mismatch in repetition {old['rep']}, request {scope}, index {idx}: {x[idx]} vs {y[idx]}"
            if old["output_ids"] != a[0]["output_ids"]:
                return f"generated workload changed across repetitions at repetition {old['rep']}"
        return a, b
    except (KeyError, TypeError, ValueError):
        return "missing or invalid comparison data"


def prompt_schedule(run):
    a, b = run["requests"]
    if a["prefill_end_ms"] <= b["prefill_start_ms"]:
        return "A then B"
    if b["prefill_end_ms"] <= a["prefill_start_ms"]:
        return "B then A"
    return "overlap"


def compare(control, candidate, plan):
    checked = validated_pair(control, candidate, plan)
    if isinstance(checked, str):
        return dict(rows=[], reasons=[checked])
    workload = control["workload"]
    try:
        a, b = [[metrics(workload, run) for run in ordered] for ordered in checked]
    except (KeyError, TypeError, ValueError, ZeroDivisionError, OverflowError):
        return dict(rows=[], reasons=["missing or invalid comparison clocks or memory"])

    rows, reasons = [], []
    # Local service intervals charge overlapping work to both requests
    # but exclude time queued behind a serial sibling. Only TTFT and
    # pair makespan put those schedules on a common prefill clock.
    schedules = {prompt_schedule(run) for side in checked for run in side}
    if len(schedules) != 1:
        reasons.append("local prompt durations and rates excluded for differing service schedules "
                       + ", ".join(sorted(schedules)))
    for request in SCOPES:
        for metric, (phase, unit, better) in METRICS.items():
            if metric not in a[0][request]:
                continue
            if request != "pair" and metric in ("prefill_ms", "prefill_tps") and len(schedules) != 1:
                continue
            x, y = [[rep[request][metric] for rep in runs] for runs in (a, b)]
            old, new = map(statistics.median, (x, y))
            signed = 100 * (new / old - 1)
            noise = max(deviation(x), deviation(y), deviation([v - u for u, v in zip(x, y)]))
            if better != "fixed":
                target = plan.get("expected_effect", {}).get(metric)
                if not positive(target):
                    reasons.append(f"{request} {metric}: missing preregistered effect")
                    continue
                floor = min(target, abs(new - old)) if new != old else target
                if noise > floor / 5:
                    reasons.append(f"{request} {metric}: observed noise {noise:.4g} {unit}, "
                                   f"required at most {floor / 5:.4g} {unit}")
                    continue
            rows.append(dict(case=workload["case"], mode=f"{workload['mode']}/{workload['setting']['name']}",
                             workload=workload, repetitions=plan["repetitions"], phase=phase, request=request,
                             metric=metric, unit=unit, better=better,
                             baseline=old, variant=new, change_pct=signed, noise=noise,
                             parity="strict ID match", evidence=[control["evidence"], candidate["evidence"]]))
    if not any(row["better"] != "fixed" for row in rows):
        rows.clear()
    return dict(rows=rows, reasons=reasons)


def history(series, audit=None):
    """Advance each valid metric only when an explicitly retained result improves it."""
    out = []
    for entry in series:
        stock, first, plan = (entry[key] for key in ("stock", "starting", "plan"))
        if stock.get("engine") != "llama" or first.get("engine") != "lwie":
            if audit is not None:
                audit.append(dict(reason="invalid engine roles in history", stock=stock.get("evidence"),
                                  starting=first.get("evidence")))
            continue
        try:
            dates = [variant["date"] for variant in entry["variants"]]
            if dates != sorted(dates) or any(date.fromisoformat(d).isoformat() != d for d in dates):
                raise ValueError("history dates must be nondecreasing ISO dates")
        except (KeyError, ValueError, TypeError):
            if audit is not None:
                audit.append(dict(reason="history dates must be nondecreasing ISO dates",
                                  starting=first.get("evidence")))
            continue

        def compared(a, b):
            result = compare(a, b, plan)
            if audit is not None and result["reasons"]:
                audit.append(dict(baseline=a["evidence"], variant=b["evidence"], reasons=result["reasons"]))
            return {(r["request"], r["metric"]): r for r in result["rows"]}

        stock_by_key = compared(stock, first)
        retained = {key: first for key in stock_by_key}
        for experiment in entry["variants"]:
            current = experiment["result"]
            declared = experiment.get("decision")
            if declared not in HISTORY_DECISIONS or not experiment.get("experiment"):
                if audit is not None:
                    audit.append(dict(reason="ineligible or incomplete experiment decision",
                                      experiment=experiment.get("experiment"), variant=current.get("evidence")))
                continue
            fixed = compared(stock, current)
            comparisons = {}
            for key, previous in retained.items():
                if key not in fixed:
                    continue
                ident = id(previous)
                if ident not in comparisons:
                    comparisons[ident] = compared(previous, current)
                row = comparisons[ident].get(key)
                if row is None:
                    continue
                direction = row["better"]
                change = row["change_pct"]
                improves = (direction == "higher" and change > 0) or (direction == "lower" and change < 0)
                worsens = bool(change) and not improves and direction != "fixed"
                if declared == "regression" and not worsens:
                    continue
                decision = declared
                if decision == "retained" and improves:
                    retained[key] = current
                elif worsens:
                    decision = "regression"
                elif decision == "retained":
                    decision = "unchanged"
                latest = row["variant"] if retained[key] is current else row["baseline"]
                out.append(dict(row, date=experiment["date"], experiment=experiment["experiment"],
                                decision=decision, stock_gap_pct=fixed[key]["change_pct"],
                                cumulative_pct=100 * (latest / stock_by_key[key]["variant"] - 1),
                                evidence=[*row["evidence"], stock["evidence"], first["evidence"]]))
    return sorted(out, key=lambda row: row["date"])


def render(snapshot, evolution):
    """Render eligible metrics once per workload, with links to the complete records."""
    names = {
        "prefill_ms": "Prompt", "prefill_tps": "Prompt", "ttft_ms": "First token",
        "generation_ms": "Generation", "generation_ms_per_token": "Generation",
        "generation_tps": "Generation", "active_generation_tps": "Shared generation",
        "end_to_end_ms": "End-to-end", "peak_rss_bytes": "Peak RSS",
    }
    sources, sections = {}, []

    def line(cells):
        return "| " + " | ".join(str(cell).replace("|", r"\|") for cell in cells) + " |"

    def link(record):
        return sources.setdefault(record, f"E{len(sources) + 1}")

    def caption(row):
        w = row["workload"]
        a, b = w["inputs"]
        n = w["output"]
        sizes = f"{a:,} + {n:,} each" if a == b else f"A {a:,} + {n:,}, B {b:,} + {n:,}"
        return (f"**{row['case']}** · {row['mode']} · {row['repetitions']} repetitions · {row['parity']}  \n"
                f"Two concurrent requests · {sizes} · {a + b:,} + {2*n:,} total input + output tokens "
                f"· capacity {w['capacity']:,} each")

    def section(title, rows, history):
        columns = (["Date", "ID", "Request", "Metric", "Previous", "Variant", "Change", "Cumulative",
                    "Stock gap", "Decision", "Evidence"] if history else
                   ["Request", "Metric", "llama.cpp", "LWIE", "Change", "Noise"])
        groups = {}
        for row in rows:
            if row["better"] == "fixed":
                continue
            key = (json.dumps(row["workload"], sort_keys=True), row["repetitions"],
                   () if history else tuple(row["evidence"]))
            groups.setdefault(key, []).append(row)
        if not groups:
            return
        sections.append(f"## {title}")
        for group in groups.values():
            first = group[0]
            text = caption(first)
            if not history:
                stock, variant = [link(x) for x in first["evidence"]]
                text += f" · [stock][{stock}] / [LWIE][{variant}]"
            sections.append(text)
            table = [line(columns), line(["---"] * len(columns))]
            for r in group:
                arrow = "↓" if r["better"] == "lower" else "↑"
                label = f"{names[r['metric']]} ({r['unit']}) {arrow}"
                fields = [r["request"], label, f"{r['baseline']:.6g}", f"{r['variant']:.6g}",
                          f"{r['change_pct']:+.2f}%"]
                if history:
                    links = " ".join(f"[{link(x)}]" for x in dict.fromkeys(r["evidence"]))
                    fields = [r["date"], r["experiment"], *fields, f"{r['cumulative_pct']:+.2f}%",
                              f"{r['stock_gap_pct']:+.2f}%", r["decision"], links]
                else:
                    fields.append(f"{r['noise']:.4g}")
                table.append(line(fields))
            sections.append("\n".join(table))

    section("LWIE against stock", snapshot, False)
    section("Chronological progress", evolution, True)
    if not sections:
        return ""
    sections.append("↓ Lower is better. ↑ Higher is better. Changes use the signed difference as a "
                    "percentage of the comparator. Noise is in the metric's unit.")
    sections.append("\n".join(f"[{label}]: <{path}>" for path, label in sources.items()))
    return "\n\n".join(sections) + "\n"


def report(manifest):
    rows, rejected = [], []

    def read_result(name):
        try:
            result = json.loads(Path(name).read_text())
            if not isinstance(result, dict):
                raise ValueError("expected an object")
            return result
        except (OSError, ValueError, TypeError) as error:
            rejected.append(dict(evidence=name, reasons=[f"unreadable measurement: {error}"]))
            return None

    for item in manifest["snapshot"]:
        stock = read_result(item["stock"])
        lwie = read_result(item["lwie"])
        if stock is None or lwie is None:
            continue
        result = (compare(stock, lwie, item["plan"]) if stock.get("engine") == "llama" else
                  dict(rows=[], reasons=["side-by-side stock measurement requires the llama engine"]))
        rows.extend(result["rows"])
        if result["reasons"]:
            rejected.append(dict(stock=item["stock"], lwie=item["lwie"], reasons=result["reasons"]))
    entries = []
    for item in manifest["history"]:
        stock = read_result(item["stock"])
        starting = read_result(item["starting"])
        if stock is None or starting is None:
            continue
        variants = []
        for variant in item["variants"]:
            record = read_result(variant["result"])
            if record is not None:
                variants.append(dict(variant, result=record))
        entries.append(dict(stock=stock, starting=starting, variants=variants, plan=item["plan"]))
    return rows, history(entries, rejected), rejected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="JSON with snapshot and history lists")
    parser.add_argument("--audit", type=Path, required=True, help="separate JSON for exclusions")
    parser.add_argument("--data", type=Path, required=True, help="exact eligible rows and workload metadata")
    args = parser.parse_args()
    rows, evolution, rejected = report(json.loads(args.manifest.read_text()))
    args.audit.write_text(json.dumps(rejected, indent=2) + "\n")
    args.data.write_text(json.dumps(dict(snapshot=rows, history=evolution), indent=2) + "\n")
    print(render(rows, evolution), end="")


if __name__ == "__main__":
    main()
